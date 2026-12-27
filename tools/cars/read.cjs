'use strict';
// Только подготовленные модели из этой папки. Одна сетка в метрах без трансформаций,
// материал на секцию, затенение в COLOR_0. В браузер уходит штатный формат models.js.
const fs = require('node:fs'), path = require('node:path');

module.exports = function readCar(id, materials) {
  const file = fs.readFileSync(path.join(__dirname, id + '.glb'));
  function check(ok) { if (!ok) throw new Error(id + '.glb: неподдерживаемая структура модели'); }
  check(file.toString('ascii', 0, 4) === 'glTF' && file.readUInt32LE(4) === 2 && file.readUInt32LE(8) === file.length);
  const end = 20 + file.readUInt32LE(12), doc = JSON.parse(file.toString('utf8', 20, end));
  check(file.toString('ascii', end + 4, end + 8) === 'BIN\0' && doc.meshes.length === 1 && doc.nodes.length === 1);
  const node = doc.nodes[0];
  check(node.mesh === 0 && !node.matrix && !node.translation && !node.rotation && !node.scale);
  function read(index, type, component, ArrayType, width) {
    const a = doc.accessors[index], b = doc.bufferViews[a.bufferView];
    check(a.type === type && a.componentType === component && !a.sparse && !b.byteStride && b.buffer === 0);
    const count = a.count * width, offset = a.byteOffset || 0;
    check(offset + count * ArrayType.BYTES_PER_ELEMENT <= b.byteLength);
    return new ArrayType(file.buffer, file.byteOffset + end + 8 + (b.byteOffset || 0) + offset, count);
  }
  const g = { v: [], n: [], t: [], m: [], ao: [], vis: [[]], c: 0 };
  for (const part of doc.meshes[0].primitives) {
    const attr = part.attributes, name = doc.materials[part.material].name;
    check((part.mode ?? 4) === 4 && Object.hasOwn(materials, name));
    const v = read(attr.POSITION, 'VEC3', 5126, Float32Array, 3);
    const n = read(attr.NORMAL, 'VEC3', 5126, Float32Array, 3);
    const color = read(attr.COLOR_0, 'VEC4', 5121, Uint8Array, 4);
    const t = read(part.indices, 'SCALAR', 5123, Uint16Array, 1);
    check(v.length === n.length && color.length / 4 === v.length / 3 && t.length % 3 === 0);
    for (let i = 0; i < v.length; i += 3) {
      g.v.push(v[i], v[i+1], v[i+2]); g.n.push(n[i], n[i+1], n[i+2]);
      g.ao.push(color[i / 3 * 4]); g.m.push(materials[name]);
      g.vis[0].push(255, 0, 0, 0); // Открытость уже учтена в затенении вершин.
    }
    for (const i of t) { check(i < v.length / 3); g.t.push(g.c + i); }
    g.c += v.length / 3;
  }
  return g;
};
