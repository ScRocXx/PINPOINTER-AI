#!/usr/bin/env python3
"""
export_photo_model.py: make the photo search model the app loads.

The model is Meta's Perception Encoder, PE-Core-S16-384 (Apache License 2.0:
it may be changed and shipped in an app; the licence goes with it, in
android/app/src/main/assets/licenses/). It turns photos and words into
vectors, so "mango" finds photos of mangoes with no words in them.

Don't go back to Apple's MobileCLIP models: their licence is for research
only and does not allow use in any product.

Run on a dev machine, Python 3.10 or newer:
  pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu
  pip install open_clip_torch timm onnx onnxruntime==1.27.0 pillow

onnxruntime must be 1.27.0, the version inside the app: 1.32.0 names the layers
differently and the script stops with "layer names changed".

Usage:
  python scripts/export_photo_model.py
  python scripts/export_photo_model.py --test-images path/to/photos

Writes to android/app/src/main/assets/models/photo/ (gitignored), which is
where MobileCLIPModule.kt and BPETokenizer.kt read them:
  image_encoder_int8.onnx     pixels [1,3,256,256] float32, RGB in 0..1, the
                              whole photo squashed to a square -> vector [1,512]
  text_encoder_int8.onnx      token ids [1,32] int64, zero padded -> vector [1,512]
  bpe_simple_vocab_16e6.txt   CLIP's word pieces, uncompressed

The model was trained at 384 px. At 256 px it is about 3x faster and finds
nearly as much, which suits slow phones. The pixel normalisation is inside
the image model. Vectors are not L2-normalised; the app does that.

After changing the model or its size, change CURRENT_EMBED_MODEL (so photos
are looked at again), add a migration that empties vec_index, and measure
STAND_OUT_GAP and MAX_VECTOR_DISTANCE (src/database/vectors.ts) again: a good
limit for one model is useless for another.
"""

import argparse
import gzip
import os
import shutil
import sys
import tempfile

import numpy as np
import torch

MODEL = 'hf-hub:timm/PE-Core-S-16-384'
IMAGE_SIZE = 256
CONTEXT_LENGTH = 32
OPSET = 17

# Lowest acceptable cosine similarity between PyTorch and INT8 vectors.
MIN_COSINE = 0.99

# Layers that must calculate in floats. Their inputs hold a few very large
# numbers, and rounding those to 8 bits ruins the answer: the first photo layer
# alone drops it to 0.969, the text one to 0.971. Found by compressing one layer
# at a time; every layer left out here stays above 0.999 on its own.
FLOAT_LAYERS = {
    '/visual/trunk/attn_pool/kv/MatMul',
    '/visual/trunk/blocks.0/attn/qkv/MatMul',
    '/visual/trunk/blocks.0/mlp/fc1/MatMul',
    '/visual/trunk/blocks.1/mlp/fc2/MatMul',
    '/visual/trunk/blocks.2/mlp/fc2/MatMul',
    '/visual/trunk/blocks.4/mlp/fc2/MatMul',
    '/visual/trunk/blocks.5/mlp/fc2/MatMul',
    '/visual/trunk/blocks.6/mlp/fc2/MatMul',
    '/text/transformer/resblocks.0/mlp/c_proj/MatMul',
}

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
DEFAULT_OUT = os.path.join(REPO_ROOT, 'android', 'app', 'src', 'main', 'assets', 'models', 'photo')

TEST_WORDS = [
    'cow', 'mango', 'samosa', 'auto rickshaw', 'temple', 'rangoli', 'birthday cake', 'family',
    'a receipt', 'medicine', 'passport', 'a dog playing in the park', 'mountains at sunset',
]


class ImageEncoder(torch.nn.Module):
    """Takes plain 0..1 pixels, so the app doesn't need to know the model's mean and std."""

    def __init__(self, model):
        super().__init__()
        self.model = model

    def forward(self, pixels):
        return self.model.encode_image((pixels - 0.5) / 0.5)


class TextEncoder(torch.nn.Module):
    def __init__(self, model):
        super().__init__()
        self.model = model

    def forward(self, ids):
        return self.model.encode_text(ids)


def pack_float_weights(path, block=64):
    """
    Store the float layers' weights as INT8 with one scale per 64 numbers, and
    rebuild the floats when the model loads. The layers still calculate in
    floats; the file is 12 MB smaller. ONNX Runtime does Cast + Mul + Reshape
    once, at load.
    """
    import onnx
    from onnx import TensorProto, helper, numpy_helper

    model = onnx.load(path)
    graph = model.graph
    used = {i for n in graph.node if n.op_type == 'MatMul' for i in n.input}
    for tensor in list(graph.initializer):
        if tensor.name not in used or tensor.data_type != TensorProto.FLOAT:
            continue
        weights = numpy_helper.to_array(tensor)
        if weights.size < 100_000 or weights.size % block:
            continue
        name, blocks = tensor.name, weights.reshape(-1, block)
        scale = np.abs(blocks).max(axis=1, keepdims=True) / 127.0
        scale[scale == 0] = 1.0
        graph.initializer.remove(tensor)
        graph.initializer.extend([
            numpy_helper.from_array(np.rint(blocks / scale).astype(np.int8), f'{name}.int8'),
            numpy_helper.from_array(scale.astype(np.float32), f'{name}.scale'),
            numpy_helper.from_array(np.array(weights.shape, np.int64), f'{name}.shape'),
        ])
        for node in reversed([
            helper.make_node('Cast', [f'{name}.int8'], [f'{name}.float'], to=TensorProto.FLOAT),
            helper.make_node('Mul', [f'{name}.float', f'{name}.scale'], [f'{name}.blocks']),
            helper.make_node('Reshape', [f'{name}.blocks', f'{name}.shape'], [name]),
        ]):
            graph.node.insert(0, node)
    onnx.checker.check_model(model)
    onnx.save(model, path)


def export(module, example, path, input_name, output_name):
    import onnx
    from onnxruntime.quantization import QuantType, quantize_dynamic
    from onnxruntime.quantization.shape_inference import quant_pre_process

    work = tempfile.mkdtemp(prefix='photo-model-')
    try:
        full, prepared = os.path.join(work, 'full.onnx'), os.path.join(work, 'prepared.onnx')
        with torch.no_grad():
            torch.onnx.export(
                module.eval(), (example,), full, input_names=[input_name], output_names=[output_name],
                opset_version=OPSET, do_constant_folding=True, dynamo=False)
        quant_pre_process(full, prepared, skip_symbolic_shape=True)
        names = {n.name for n in onnx.load(prepared).graph.node}
        keep = [n for n in FLOAT_LAYERS if n in names]
        kind = '/visual/' if '/visual/' in ' '.join(names) else '/text/'
        missing = [n for n in FLOAT_LAYERS if n.startswith(kind) and n not in names]
        assert not missing, f'layer names changed? not found: {missing}'
        # Not Conv: ONNX Runtime can't run the INT8 version of the patch layer.
        quantize_dynamic(prepared, path, weight_type=QuantType.QInt8, per_channel=True,
                         op_types_to_quantize=['MatMul', 'Gemm', 'Gather'], nodes_to_exclude=keep)
        pack_float_weights(path)
    finally:
        shutil.rmtree(work, ignore_errors=True)
    print(f'  {os.path.basename(path)}: {os.path.getsize(path) / 1e6:.1f} MB')


def cosine(a, b):
    a = a / np.linalg.norm(a, axis=-1, keepdims=True)
    b = b / np.linalg.norm(b, axis=-1, keepdims=True)
    return (a * b).sum(-1)


def test_images(folder):
    from PIL import Image

    images = []
    if folder:
        names = sorted(n for n in os.listdir(folder) if n.lower().endswith(('.jpg', '.jpeg', '.png', '.webp')))
        images = [Image.open(os.path.join(folder, n)) for n in names[:40]]
    else:
        # Smooth coloured shapes: enough to catch a broken conversion.
        y, x = np.mgrid[0:IMAGE_SIZE, 0:IMAGE_SIZE] / IMAGE_SIZE
        for i in range(6):
            wave = [np.sin((i + 1) * 3 * x + c) * np.cos((i + 2) * 2 * y - c) * 0.5 + 0.5 for c in range(3)]
            images.append(Image.fromarray((np.stack(wave, -1) * 255).astype(np.uint8)))
    pixels = [np.asarray(im.convert('RGB').resize((IMAGE_SIZE, IMAGE_SIZE), Image.BILINEAR), np.float32) / 255
              for im in images]
    return np.stack(pixels).transpose(0, 3, 1, 2)


def main():
    import onnxruntime as ort
    import open_clip
    import open_clip.tokenizer as clip_tokenizer

    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--out', default=DEFAULT_OUT, help='output folder (default: the app\'s assets)')
    parser.add_argument('--test-images', help='folder of photos to check the INT8 model against')
    args = parser.parse_args()
    os.makedirs(args.out, exist_ok=True)

    print('[1/4] Loading PE-Core-S16 (Meta, Apache 2.0)...')
    model = open_clip.create_model(MODEL).eval()
    model.visual.trunk.set_input_size((IMAGE_SIZE, IMAGE_SIZE))
    tokens = clip_tokenizer.SimpleTokenizer(context_length=CONTEXT_LENGTH)(TEST_WORDS)

    print('[2/4] Converting to INT8...')
    image_path = os.path.join(args.out, 'image_encoder_int8.onnx')
    text_path = os.path.join(args.out, 'text_encoder_int8.onnx')
    image_encoder, text_encoder = ImageEncoder(model), TextEncoder(model)
    export(image_encoder, torch.rand(1, 3, IMAGE_SIZE, IMAGE_SIZE), image_path, 'pixels', 'vector')
    export(text_encoder, tokens[:1], text_path, 'ids', 'vector')

    print('[3/4] Writing the word pieces...')
    packed = os.path.join(os.path.dirname(clip_tokenizer.__file__), 'bpe_simple_vocab_16e6.txt.gz')
    with gzip.open(packed, 'rb') as source, open(os.path.join(args.out, 'bpe_simple_vocab_16e6.txt'), 'wb') as dest:
        shutil.copyfileobj(source, dest)

    print('[4/4] Checking INT8 against the original...')
    pixels = test_images(args.test_images)
    with torch.no_grad():
        want_image = image_encoder(torch.from_numpy(pixels)).numpy()
        want_text = text_encoder(tokens).numpy()
    image, text = (ort.InferenceSession(p, providers=['CPUExecutionProvider']) for p in (image_path, text_path))
    got_image = np.concatenate([image.run(None, {'pixels': p[None]})[0] for p in pixels])
    got_text = np.concatenate([text.run(None, {'ids': t[None].numpy().astype(np.int64)})[0] for t in tokens])
    image_cos, text_cos = cosine(want_image, got_image), cosine(want_text, got_text)
    print(f'  photos: cosine min {image_cos.min():.4f} mean {image_cos.mean():.4f}')
    print(f'  words:  cosine min {text_cos.min():.4f} mean {text_cos.mean():.4f}')
    if min(image_cos.min(), text_cos.min()) < MIN_COSINE:
        sys.exit(f'FAILED: the INT8 model drifted below {MIN_COSINE}. Don\'t ship it.')
    print(f'Done: {args.out}')


if __name__ == '__main__':
    main()
