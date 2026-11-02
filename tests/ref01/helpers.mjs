import { readFile } from 'node:fs/promises';

// Resolve from this module so tests also work when started outside the repository.
export async function loadFixture(name) {
  return JSON.parse(await readFile(new URL(`../fixtures/ref01/${name}`, import.meta.url), 'utf8'));
}

// Materialize the REF-01 input recipe only; this does not call a calculation model.
export function buildProject(base, scenario, recipe) {
  if (recipe.baseOreAmountMode !== 'kgPerTHm'
      || recipe.projectOreAmountMode !== 'fraction'
      || recipe.fluxAmountMode !== 'kgPerTHm') {
    throw new Error('Unsupported REF-01 amount modes');
  }
  const total = base.IronOreMaterials.reduce((sum, material) => sum + material.Amount, 0);
  if (!Number.isFinite(total) || total <= 0) {
    throw new Error('Positive finite base ore total required');
  }
  const project = structuredClone(base);
  project.Name = recipe.copyRule.projectName;
  for (const material of project.IronOreMaterials) material.Amount /= total;
  for (const change of scenario.changes) {
    if (change.path !== 'Blast.NaturalGasM3PerTHm' || change.operation !== 'add'
        || !Number.isFinite(change.value)) {
      throw new Error('Unsupported REF-01 scenario change');
    }
    project.Blast.NaturalGasM3PerTHm += change.value;
  }
  return project;
}
