#!/usr/bin/env python3
"""
shrink_whisper.py — make the voice model's decoder 78 MB smaller.

The INT8 Whisper decoder from sherpa-onnx (base.en-decoder.int8.onnx, 131 MB)
still holds its word table (51,864 words x 512) as 106 MB of 32-bit floats.
This stores the table as INT8 with one scale per 64 numbers (28 MB) and
rebuilds the floats when the model loads. (One scale per word saves 1.5 MB
more, but words with one large number in them lose too much detail.) ONNX Runtime folds that away once, at load,
so speed and memory stay the same; only the table's rounding changes.

Run on a dev machine after `npm install` has downloaded the model:
  pip install numpy onnx
  python scripts/shrink_whisper.py

It rewrites the file in place, and does nothing if it was already shrunk.
Use --out to write somewhere else and compare the two first.
"""

import argparse
import os
import sys

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper

TABLE = 'textDecoder.token_embedding.weight'
REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
DEFAULT = os.path.join(
    REPO_ROOT, 'android', 'app', 'src', 'main', 'assets', 'models', 'whisper', 'base.en-decoder.int8.onnx')
# Numbers that share one scale. Fewer is more exact, and a little bigger.
BLOCK = 64
# Every word's vector must keep pointing the same way.
MIN_COSINE = 0.999


def shrink(model):
    """Swap the float table for INT8 + scales. False when there is no float table left."""
    graph = model.graph
    table = next((t for t in graph.initializer if t.name == TABLE), None)
    if table is None or table.data_type != TensorProto.FLOAT:
        return False
    weights = numpy_helper.to_array(table)

    blocks = weights.reshape(-1, BLOCK)
    scale = np.abs(blocks).max(axis=1, keepdims=True) / 127.0
    scale[scale == 0] = 1.0
    small = np.clip(np.rint(blocks / scale), -127, 127).astype(np.int8)

    rebuilt = (small.astype(np.float32) * scale).reshape(weights.shape)
    dot = (weights * rebuilt).sum(axis=1)
    size = np.linalg.norm(weights, axis=1) * np.linalg.norm(rebuilt, axis=1)
    worst = float((dot[size > 0] / size[size > 0]).min())
    print(f'word table: worst cosine {worst:.6f}')
    if worst < MIN_COSINE:
        sys.exit('The INT8 table drifts too far from the original. Nothing written.')

    graph.initializer.remove(table)
    graph.initializer.extend([
        numpy_helper.from_array(small, f'{TABLE}.int8'),
        numpy_helper.from_array(scale.astype(np.float32), f'{TABLE}.scale'),
        numpy_helper.from_array(np.array(weights.shape, dtype=np.int64), f'{TABLE}.shape'),
    ])
    # Cast + Mul + Reshape, not DequantizeLinear: ONNX Runtime folds these at load, but
    # leaves DequantizeLinear to run again for every word.
    for node in reversed([
        helper.make_node('Cast', [f'{TABLE}.int8'], [f'{TABLE}.float'], name='word_table_cast', to=TensorProto.FLOAT),
        helper.make_node('Mul', [f'{TABLE}.float', f'{TABLE}.scale'], [f'{TABLE}.blocks'], name='word_table_scale'),
        helper.make_node('Reshape', [f'{TABLE}.blocks', f'{TABLE}.shape'], [TABLE], name='word_table_shape'),
    ]):
        graph.node.insert(0, node)
    return True


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--model', default=DEFAULT)
    parser.add_argument('--out', help='write here instead of replacing the model')
    args = parser.parse_args()

    if not os.path.exists(args.model):
        sys.exit(f'Not found: {args.model}\nRun `node download-models.js` first.')
    before = os.path.getsize(args.model)
    model = onnx.load(args.model)
    if not shrink(model):
        print('Already shrunk: nothing to do.')
        return
    onnx.checker.check_model(model)
    out = args.out or args.model
    onnx.save(model, out + '.tmp')
    os.replace(out + '.tmp', out)
    print(f'{before / 1e6:.1f} MB -> {os.path.getsize(out) / 1e6:.1f} MB  {out}')


if __name__ == '__main__':
    main()
