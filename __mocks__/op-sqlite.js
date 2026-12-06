/**
 * __mocks__/op-sqlite.js — in-memory mock of @op-engineering/op-sqlite
 *
 * Implements just enough of the op-sqlite API (`open()` → db with
 * `executeSync` / `execute`) to run src/Database.ts for real in jest:
 *   - document_index table (INSERT/DELETE/SELECT, UNIQUE-ish filePath handling
 *     is done by the app's DELETE-before-INSERT pattern)
 *   - vec_index table (embedding storage)
 *   - files table (per-file indexing state, checked-file counts) and PRAGMA user_version
 *   - indexing_state table (key → value: the photo check's cursor, the file
 *     being read, the run log)
 *   - FTS5 MATCH queries → case-insensitive substring matching over
 *     content + title (AND/OR term logic honored)
 *   - LIKE fallback queries → evaluates the generated WHERE clause
 *   - last_insert_rowid(), COUNT(*), transactions (BEGIN/COMMIT/ROLLBACK
 *     with snapshot/restore, nesting-safe)
 *   - DDL (CREATE TABLE / VIRTUAL TABLE / TRIGGER / ALTER / PRAGMA) → no-op
 *
 * Routed via jest.config.js moduleNameMapper so tests always use this
 * deterministic in-memory implementation instead of the native module.
 */

const splitTopLevel = (sql, delimiter) => {
  // Split on delimiter, ignoring delimiters nested inside parentheses.
  const parts = [];
  let depth = 0;
  let current = '';
  const d = delimiter.toUpperCase();
  const upper = sql.toUpperCase();
  for (let i = 0; i < sql.length; i++) {
    if (sql[i] === '(') depth++;
    if (sql[i] === ')') depth--;
    if (depth === 0 && upper.startsWith(d, i)) {
      parts.push(current);
      current = '';
      i += d.length - 1;
    } else {
      current += sql[i];
    }
  }
  parts.push(current);
  return parts;
};

const parseSelectColumns = (selectList) => {
  // Returns [{ key }] — the output property name for each selected column.
  return splitTopLevel(selectList, ',').map((col) => {
    const c = col.trim();
    const asMatch = c.match(/^(.*)\s+AS\s+([A-Za-z_][\w]*)$/i);
    if (asMatch) return { key: asMatch[2] };
    // Strip table prefix: d.id → id ; fts_index MATCH … never lands here
    const dot = c.lastIndexOf('.');
    const bare = (dot >= 0 ? c.slice(dot + 1) : c).trim();
    // Expression columns without alias (e.g. SUM(...)) → shouldn't happen;
    // give them a synthetic key so projection never crashes.
    if (/[()]/.test(bare)) return { key: '__expr', expr: true };
    return { key: bare };
  });
};

class MockDB {
  constructor(name) {
    this.name = name;
    this.documents = [];
    this.vectors = [];
    this.files = new Map();
    this.state = new Map();
    this.userVersion = 0;
    this._autoId = 1;
    this._lastInsertId = null;
    this._txStack = [];
  }

  // ── op-sqlite API surface ──────────────────────────────────────────────
  executeSync(sql, params) {
    return this._exec(sql, params || []);
  }

  execute(sql, params) {
    return this._exec(sql, params || []);
  }

  close() {}

  // Test helper: wipe everything (mirrors a fresh install)
  __reset() {
    this.documents = [];
    this.vectors = [];
    this.files = new Map();
    this.state = new Map();
    this.userVersion = 0;
    this._autoId = 1;
    this._lastInsertId = null;
    this._txStack = [];
  }

  // ── internals ──────────────────────────────────────────────────────────
  _snapshot() {
    return {
      documents: this.documents.map((r) => ({ ...r })),
      vectors: this.vectors.map((r) => ({ ...r })),
      files: new Map([...this.files].map(([k, v]) => [k, { ...v }])),
      state: new Map(this.state),
      userVersion: this.userVersion,
      autoId: this._autoId,
      lastInsertId: this._lastInsertId,
    };
  }

  _restore(s) {
    this.documents = s.documents;
    this.vectors = s.vectors;
    this.files = s.files;
    this.state = s.state;
    this.userVersion = s.userVersion;
    this._autoId = s.autoId;
    this._lastInsertId = s.lastInsertId;
  }

  _project(rows, selectList, extra = {}) {
    const cols = parseSelectColumns(selectList);
    return rows.map((row) => {
      const out = {};
      cols.forEach(({ key, expr }) => {
        if (expr) {
          out[key] = extra[key] !== undefined ? extra[key] : 1.0;
        } else if (extra[key] !== undefined && row[key] === undefined) {
          out[key] = extra[key];
        } else {
          out[key] = row[key];
        }
      });
      // Carry through any extra computed columns (e.g. rrf_score)
      Object.keys(extra).forEach((k) => {
        if (!(k in out)) out[k] = extra[k];
      });
      return out;
    });
  }

  _selectList(sql) {
    const m = sql.match(/SELECT\s+([\s\S]+?)\s+FROM\s/i);
    return m ? m[1] : '*';
  }

  _exec(sql, params) {
    const q = sql.replace(/\s+/g, ' ').trim();
    const up = q.toUpperCase();

    // PRAGMA user_version (read / write) — schema migrations
    if (/^PRAGMA user_version\s*;?$/i.test(q)) {
      return { rows: [{ user_version: this.userVersion }] };
    }
    const setVersion = q.match(/^PRAGMA user_version\s*=\s*(\d+)/i);
    if (setVersion) {
      this.userVersion = parseInt(setVersion[1], 10);
      return { rows: [] };
    }

    // DDL / PRAGMA → no-op success
    if (/^(PRAGMA|CREATE|ALTER)\b/.test(up)) return { rows: [] };

    // Transactions (nesting-safe via snapshot stack)
    if (/^BEGIN\b/.test(up)) {
      this._txStack.push(this._snapshot());
      return { rows: [] };
    }
    if (/^COMMIT\b/.test(up)) {
      this._txStack.pop();
      return { rows: [] };
    }
    if (/^ROLLBACK\b/.test(up)) {
      const s = this._txStack.pop();
      if (s) this._restore(s);
      return { rows: [] };
    }

    // INSERT INTO document_index (cols…) VALUES (…)
    if (/^INSERT INTO document_index\s*\(/i.test(q)) {
      const m = q.match(/^INSERT INTO document_index\s*\(([^)]+)\)/i);
      const cols = m[1].split(',').map((c) => c.trim());
      const row = { id: this._autoId++ };
      cols.forEach((c, i) => {
        row[c] = params[i];
      });
      this.documents.push(row);
      this._lastInsertId = row.id;
      return { rows: [] };
    }

    // indexing_state table: one value per key
    if (/^INSERT OR REPLACE INTO indexing_state \(key, value, updated_at\) VALUES/i.test(q)) {
      this.state.set(params[0], { value: params[1], updated_at: params[2] });
      return { rows: [] };
    }
    if (/^SELECT value FROM indexing_state WHERE key = \?/i.test(q)) {
      const hit = this.state.get(params[0]);
      return { rows: hit ? [{ value: hit.value }] : [] };
    }
    if (/^DELETE FROM indexing_state WHERE key = \?/i.test(q)) {
      this.state.delete(params[0]);
      return { rows: [] };
    }

    // files table: INSERT OR REPLACE / INSERT OR IGNORE (cols…) VALUES (…)
    const filesInsert = q.match(/^INSERT OR (REPLACE|IGNORE) INTO files\s*\(([^)]+)\)/i);
    if (filesInsert) {
      const cols = filesInsert[2].split(',').map((c) => c.trim());
      const row = {};
      cols.forEach((c, i) => {
        row[c] = params[i] === undefined ? null : params[i];
      });
      if (filesInsert[1].toUpperCase() === 'IGNORE' && this.files.has(row.uri)) return { rows: [] };
      this.files.set(row.uri, row);
      return { rows: [] };
    }
    if (/^SELECT .+ FROM files WHERE uri = \?/i.test(q)) {
      const hit = this.files.get(params[0]);
      return { rows: hit ? this._project([hit], this._selectList(q)) : [] };
    }
    if (/^SELECT ocr_status, embed_status, COUNT\(\*\) AS cnt FROM files GROUP BY/i.test(q)) {
      const groups = new Map();
      for (const f of this.files.values()) {
        const key = `${f.ocr_status}|${f.embed_status}`;
        const g = groups.get(key) || { ocr_status: f.ocr_status, embed_status: f.embed_status, cnt: 0 };
        g.cnt++;
        groups.set(key, g);
      }
      return { rows: [...groups.values()] };
    }
    if (/^SELECT kind, ocr_status, COUNT\(\*\) AS cnt FROM files GROUP BY kind, ocr_status/i.test(q)) {
      const groups = new Map();
      for (const f of this.files.values()) {
        const key = `${f.kind}|${f.ocr_status}`;
        const g = groups.get(key) || { kind: f.kind, ocr_status: f.ocr_status, cnt: 0 };
        g.cnt++;
        groups.set(key, g);
      }
      return { rows: [...groups.values()] };
    }
    if (/^SELECT COUNT\(\*\) AS cnt FROM files WHERE kind = \? AND ocr_status != 'pending'/i.test(q)) {
      let cnt = 0;
      for (const f of this.files.values()) if (f.kind === params[0] && f.ocr_status !== 'pending') cnt++;
      return { rows: [{ cnt }] };
    }
    if (/^DELETE FROM files\s*;?\s*$/i.test(q)) {
      this.files = new Map();
      return { rows: [] };
    }
    if (/^DELETE FROM files WHERE uri = \?/i.test(q)) {
      this.files.delete(params[0]);
      return { rows: [] };
    }

    // Paged walk over the index (pruning deleted files)
    // Duplicates: a file with the same bytes whose words are read
    if (/^SELECT uri FROM files WHERE fingerprint = \? AND uri != \? AND ocr_status = 'done' LIMIT 1/i.test(q)) {
      const [fp, except] = params;
      const hit = [...this.files.values()].find((f) => f.fingerprint === fp && f.uri !== except && f.ocr_status === 'done');
      return { rows: hit ? [{ uri: hit.uri }] : [] };
    }
    // ... and whose vector is made by the current model
    if (/^SELECT uri FROM files WHERE fingerprint = \? AND uri != \? AND embed_status = 'done' AND embed_model = \? LIMIT 1/i.test(q)) {
      const [fp, except, model] = params;
      const hit = [...this.files.values()].find(
        (f) => f.fingerprint === fp && f.uri !== except && f.embed_status === 'done' && f.embed_model === model,
      );
      return { rows: hit ? [{ uri: hit.uri }] : [] };
    }
    if (/^SELECT uri, fingerprint FROM files WHERE fingerprint IS NOT NULL AND uri IN \(/i.test(q)) {
      const wanted = new Set(params);
      const rows = [...this.files.values()]
        .filter((f) => f.fingerprint && wanted.has(f.uri))
        .map((f) => ({ uri: f.uri, fingerprint: f.fingerprint }));
      return { rows };
    }
    if (/^SELECT embedding FROM vec_index WHERE document_id = \? LIMIT 1/i.test(q)) {
      const [id] = params;
      const hit = this.vectors.find((v) => v.document_id === id);
      return { rows: hit ? [{ embedding: hit.embedding }] : [] };
    }

    // The newest photos and papers (listNewest), optionally one type
    if (/FROM document_index\s+(WHERE type = \? )?ORDER BY taken_at DESC, id DESC\s+LIMIT \?/i.test(q)) {
      const typed = /WHERE type = \?/i.test(q);
      const type = typed ? params[0] : null;
      const limit = params[params.length - 1];
      const key = (r) => (typeof r.taken_at === 'number' ? r.taken_at : -Infinity);
      const rows = this.documents
        .filter((r) => !type || r.type === type)
        .sort((a, b) => key(b) - key(a) || b.id - a.id)
        .slice(0, limit);
      return { rows: this._project(rows, this._selectList(q)) };
    }

    // Photos and papers from some time windows, newest first
    if (/FROM document_index\s+WHERE \(taken_at >= \? AND taken_at < \?\)/i.test(q)) {
      const limit = params[params.length - 1];
      const windows = [];
      for (let i = 0; i + 1 < params.length - 1; i += 2) windows.push([params[i], params[i + 1]]);
      const rows = this.documents
        .filter((r) => typeof r.taken_at === 'number' && windows.some(([a, b]) => r.taken_at >= a && r.taken_at < b))
        .sort((a, b) => b.taken_at - a.taken_at)
        .slice(0, limit);
      return { rows: this._project(rows, this._selectList(q)) };
    }
    if (/^UPDATE document_index SET taken_at = \? WHERE filePath = \?/i.test(q)) {
      const [takenAt, filePath] = params;
      this.documents.filter((r) => r.filePath === filePath).forEach((r) => (r.taken_at = takenAt));
      return { rows: [] };
    }

    // fts5vocab over the search index: every token with how many rows contain it
    if (/^SELECT term, doc FROM temp\.fts_vocab (WHERE term >= \? AND term < \? AND doc >= \? )?ORDER BY doc DESC LIMIT \?/i.test(q)) {
      const ranged = /WHERE term >= \?/i.test(q);
      const [from, to, minDocs] = ranged ? params : [null, null, 0];
      const limit = params[params.length - 1];
      const counts = new Map();
      for (const d of this.documents) {
        const toks = new Set(
          `${d.title || ''} ${d.content || ''}`
            .normalize('NFC')
            .split(/[^\p{L}\p{N}\p{Co}\p{Mn}\p{Mc}]+/u)
            .filter(Boolean)
            .map((t) => t.toLowerCase()),
        );
        toks.forEach((t) => counts.set(t, (counts.get(t) || 0) + 1));
      }
      const rows = [...counts]
        .filter(([term, doc]) => !ranged || (term >= from && term < to && doc >= minDocs))
        .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
        .slice(0, limit)
        .map(([term, doc]) => ({ term, doc }));
      return { rows };
    }

    // Re-keying the search tail: rows with their text, in id order
    if (/^SELECT id, title, content FROM document_index WHERE id > \? ORDER BY id LIMIT \?/i.test(q)) {
      const [afterId, limit] = params;
      const rows = this.documents
        .filter((r) => r.id > afterId)
        .sort((a, b) => a.id - b.id)
        .slice(0, limit)
        .map((r) => ({ id: r.id, title: r.title, content: r.content }));
      return { rows };
    }
    if (/^SELECT id, filePath, type FROM document_index WHERE id > \? ORDER BY id LIMIT \?/i.test(q)) {
      const [afterId, limit] = params;
      const rows = this.documents
        .filter((r) => r.id > afterId)
        .sort((a, b) => a.id - b.id)
        .slice(0, limit)
        .map((r) => ({ id: r.id, filePath: r.filePath, type: r.type }));
      return { rows };
    }

    // Full scans used by the files-table migration
    if (/^SELECT id, filePath, type FROM document_index\s*;?$/i.test(q)) {
      return { rows: this.documents.map((r) => ({ id: r.id, filePath: r.filePath, type: r.type })) };
    }
    if (/^SELECT document_id FROM vec_index\s*;?$/i.test(q)) {
      return { rows: this.vectors.map((v) => ({ document_id: v.document_id })) };
    }

    // INSERT INTO vec_index
    if (/^INSERT INTO vec_index/i.test(q)) {
      const [document_id, embedding] = params;
      this.vectors.push({ document_id, embedding });
      return { rows: [] };
    }

    // DELETE variants
    if (/^DELETE FROM document_index WHERE filePath = \?/i.test(q)) {
      const [p] = params;
      this.documents = this.documents.filter((r) => r.filePath !== p);
      return { rows: [] };
    }
    if (/^DELETE FROM document_index\s*;?\s*$/i.test(q)) {
      this.documents = [];
      return { rows: [] };
    }
    if (/^DELETE FROM fts_index/i.test(q)) return { rows: [] }; // FTS is virtual over documents
    if (/^DELETE FROM vec_index\s*;?\s*$/i.test(q)) {
      this.vectors = [];
      return { rows: [] };
    }
    if (/^DELETE FROM vec_index WHERE document_id = \?/i.test(q)) {
      const [id] = params;
      this.vectors = this.vectors.filter((v) => v.document_id !== id);
      return { rows: [] };
    }

    // SELECT last_insert_rowid()
    if (/last_insert_rowid\(\)/i.test(q)) {
      return { rows: [{ id: this._lastInsertId }] };
    }

    // SELECT COUNT(*) as cnt FROM …
    if (/SELECT COUNT\(\*\) as cnt FROM vec_index/i.test(q)) {
      return { rows: [{ cnt: this.vectors.length }] };
    }
    if (/SELECT COUNT\(\*\) as cnt FROM document_index/i.test(q)) {
      return { rows: [{ cnt: this.documents.length }] };
    }

    // Migration 2: read every row, rewrite one row's content
    if (/^SELECT id, title, content FROM document_index;?$/i.test(q)) {
      return { rows: this.documents.map((r) => ({ id: r.id, title: r.title, content: r.content })) };
    }
    if (/^UPDATE document_index SET content = \? WHERE id = \?/i.test(q)) {
      const [content, id] = params;
      const hit = this.documents.find((r) => r.id === id);
      if (hit) hit.content = content;
      return { rows: [] };
    }
    // Migration 5: re-mask a row's title
    if (/^UPDATE document_index SET title = \? WHERE id = \?/i.test(q)) {
      const [title, id] = params;
      const hit = this.documents.find((r) => r.id === id);
      if (hit) hit.title = title;
      return { rows: [] };
    }

    // Point lookups
    if (/FROM document_index WHERE filePath = \?/i.test(q)) {
      const [p] = params;
      const hit = this.documents.find((r) => r.filePath === p);
      return { rows: hit ? this._project([hit], this._selectList(q)) : [] };
    }
    if (/FROM vec_index WHERE document_id = \?/i.test(q)) {
      const [id] = params;
      const hit = this.vectors.find((v) => v.document_id === id);
      return { rows: hit ? [{ document_id: hit.document_id }] : [] };
    }

    // Images that still need a vector (backfill), per the files-table rules
    if (/FROM document_index d LEFT JOIN files f ON f.uri = d.filePath/i.test(q)) {
      const [beforeId, maxAttempts, model, limit] = params;
      const withVec = new Set(this.vectors.map((v) => v.document_id));
      const needs = (r) => {
        const f = this.files.get(r.filePath);
        if (!f) return !withVec.has(r.id);
        if (f.ocr_status !== 'done') return false;
        return (
          f.embed_status === 'pending' ||
          (f.embed_status === 'failed' && f.attempts < maxAttempts) ||
          (f.embed_status === 'done' && (f.embed_model == null || f.embed_model !== model))
        );
      };
      const rows = this.documents
        .filter((r) => r.type === 'IMAGE' && r.id < beforeId && needs(r))
        .sort((a, b) => b.id - a.id)
        .slice(0, limit)
        .map((r) => ({ id: r.id, filePath: r.filePath }));
      return { rows };
    }

    // sqlite-vec: nearest photos (KNN) and the distance of the photo at an offset
    if (/FROM vec_index\s+WHERE embedding MATCH vec_f32\(\?\) AND k = \?/i.test(q)) {
      const [blob, k] = params;
      return { rows: this._vectorDistances(blob).slice(0, k) };
    }
    // Sampled distances for the far-photo yardstick: every stride-th document_id.
    if (/^SELECT vec_distance_l2\(embedding, vec_f32\(\?\)\) AS distance\s+FROM vec_index\s+WHERE document_id % \? = 0/i.test(q)) {
      const [blob, stride] = params;
      const rows = this._vectorDistances(blob).filter((r) => r.document_id % stride === 0);
      this.sampledDistanceReads = (this.sampledDistanceReads || 0) + rows.length;
      return { rows: rows.map((r) => ({ distance: r.distance })) };
    }
    if (/^SELECT vec_distance_l2\(embedding, vec_f32\(\?\)\) AS distance\s+FROM vec_index ORDER BY distance LIMIT 1 OFFSET \?/i.test(q)) {
      const [blob, offset] = params;
      const row = this._vectorDistances(blob)[offset];
      return { rows: row ? [{ distance: row.distance }] : [] };
    }

    // Rows by id (look-alike photos)
    if (/FROM document_index\s+WHERE (type = 'IMAGE' AND )?id IN \(/i.test(q)) {
      const ids = new Set(params);
      const imagesOnly = /type = 'IMAGE'/i.test(q);
      const rows = this.documents.filter((r) => ids.has(r.id) && (!imagesOnly || r.type === 'IMAGE'));
      return { rows: this._project(rows, this._selectList(q)) };
    }

    // FTS5 MATCH
    if (/\bMATCH\b/i.test(q)) return this._ftsSearch(q, params);

    // LIKE fallback
    if (/\bLIKE\b/i.test(q)) return this._likeSearch(q, params);

    // Vault listing: WHERE type = 'DOCUMENT'
    if (/FROM document_index WHERE type = 'DOCUMENT'/i.test(q)) {
      const rows = this.documents
        .filter((r) => r.type === 'DOCUMENT')
        .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
      return { rows: this._project(rows, this._selectList(q)) };
    }

    // Unknown statement → empty result (mirrors a failed query the app catches)
    return { rows: [] };
  }

  _matchTerms(matchParam) {
    // FTS5 term strings look like: "aadhaar"* AND "card"*  or  "x"* OR "y"*
    // or grouped: ("bill"* OR "qkbil") AND ("card"* OR "qkkrd")
    const quoted = (str) => {
      const out = [];
      const re = /"([^"]+)"\*?/g;
      let m;
      while ((m = re.exec(str)) !== null) out.push(m[1].toLowerCase());
      return out;
    };
    const andParts = splitTopLevel(matchParam, ' AND ');
    if (andParts.length > 1) {
      return { groups: andParts.map(quoted), isOr: false };
    }
    const orParts = splitTopLevel(matchParam, ' OR ');
    return { groups: orParts.map(quoted), isOr: orParts.length > 1 };
  }

  _docMatchesTerms(doc, groups, isOr) {
    const hay = `${doc.title || ''} ${doc.content || ''}`.toLowerCase();
    const groupHit = (g) => g.some((t) => hay.includes(t));
    return isOr ? groups.some(groupHit) : groups.every(groupHit);
  }

  /** Every stored vector's L2 distance to the query blob, closest first. */
  _vectorDistances(blob) {
    const floats = (b) => new Float32Array(b.buffer, b.byteOffset, Math.floor(b.byteLength / 4));
    const query = floats(blob);
    return this.vectors
      .map((v) => {
        const e = floats(v.embedding);
        let sum = 0;
        for (let i = 0; i < query.length; i++) sum += (query[i] - e[i]) ** 2;
        return { document_id: v.document_id, distance: Math.sqrt(sum) };
      })
      .sort((a, b) => a.distance - b.distance);
  }

  _ftsSearch(q, params) {
    const matchParam = String(params[params.length - 1] ?? '');
    const { groups, isOr } = this._matchTerms(matchParam);
    let rows = this.documents.filter((d) => this._docMatchesTerms(d, groups, isOr));
    // Honour the query's LIMIT (a fixed 50 hid that collection searches stopped at 50).
    const limit = q.match(/LIMIT\s+(\d+)/i);
    rows = rows.slice(0, limit ? Number(limit[1]) : 50);
    return { rows: this._withFingerprints(q, this._project(rows, this._selectList(q))) };
  }

  // `LEFT JOIN files fs ON fs.uri = d.filePath` + `fs.fingerprint`: fill it from the files table.
  _withFingerprints(q, rows) {
    if (!/LEFT JOIN files fs ON fs\.uri = d\.filePath/i.test(q)) return rows;
    return rows.map((r) => ({ ...r, fingerprint: this.files.get(r.filePath)?.fingerprint ?? null }));
  }

  _likeSearch(q, params) {
    const whereRaw = q.split(/WHERE/i)[1] || '';
    const where = whereRaw.split(/ORDER BY/i)[0];
    // Top-level groups: ( … ) AND ( … )
    const groups = splitTopLevel(where, 'AND').map((g) => g.replace(/^\(|\)$/g, '').trim());
    let pIdx = 0;
    const groupTests = groups.map((g) => {
      const atoms = [...g.matchAll(/(\w+)\s+LIKE\s+\?/gi)];
      const tests = atoms.map((a) => {
        const col = a[1];
        const needle = String(params[pIdx++] ?? '').replace(/%/g, '').toLowerCase();
        return (row) => String(row[col] ?? '').toLowerCase().includes(needle);
      });
      return (row) => tests.some((t) => t(row));
    });
    let rows = this.documents.filter((r) => groupTests.every((f) => f(r)));
    rows = rows.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0)).slice(0, 50);
    return { rows: this._withFingerprints(q, this._project(rows, this._selectList(q))) };
  }
}

const instances = new Map();

/** Open (or reuse) a named in-memory database. */
const open = jest.fn((options = {}) => {
  const name = options.name || ':memory:';
  if (!instances.has(name)) instances.set(name, new MockDB(name));
  return instances.get(name);
});

/** Test helper — drop all open instances so the next open() is pristine. */
const __resetAll = () => {
  instances.clear();
  open.mockClear();
};

module.exports = { open, __resetAll, MockDB };
module.exports.default = { open, __resetAll };
