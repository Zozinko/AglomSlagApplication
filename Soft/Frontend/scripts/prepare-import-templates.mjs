import { copyFile, mkdir, rm } from 'node:fs/promises';

const examples = new URL('../../../examples/import/', import.meta.url);
const output = new URL('../public/import-templates/', import.meta.url);
const templates = [
  ['monthly-xlsx/monthly-control.xlsx', 'monthly-control.xlsx'],
  ['monthly-json/monthly-2008-01.json', 'monthly-2008-01.json'],
];

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
await Promise.all(templates.map(([source, name]) => copyFile(new URL(source, examples), new URL(name, output))));
