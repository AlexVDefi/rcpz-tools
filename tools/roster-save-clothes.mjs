#!/usr/bin/env node
import fs from 'node:fs';
import { parsePlayerSave } from '../shared/save-parser.js';

const [inPath, outPath] = process.argv.slice(2);
if (!inPath || !outPath) throw new Error('usage: roster-save-clothes.mjs <in.json {account: {name, worldVersion, data(base64)}}> <out.json>');

const esc = (v) => String(v ?? '').replace(/[%;,=\r\n]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);
const rgb = (c) => (c ? c.join(',') : ',,');
const field = (c) => `${esc(c.fullType)},${esc(c.clothingItemName)},${rgb(c.tint)},${c.textureChoice ?? ''},${c.hue ?? ''},${c.baseTexture ?? ''}`;

const rows = JSON.parse(fs.readFileSync(inPath, 'utf8'));
const out = {};
for (const [account, row] of Object.entries(rows)) {
  const p = parsePlayerSave(Buffer.from(row.data, 'base64'), { name: row.name, worldVersion: Number(row.worldVersion) });
  if (p.ok && p.clothing?.length) out[account] = p.clothing.map(field);
}
fs.writeFileSync(outPath, JSON.stringify(out));
console.log(`${Object.keys(out).length} of ${Object.keys(rows).length} outfits read from the save`);
