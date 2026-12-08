import assert from 'node:assert/strict';
import {
  addReputationPoints, applyReputationDeltas, FACTION_ITEM_FLAG, factionItemKey, factionItemPlan, factionTierName, normalizeFactions, normalizeLink,
  readLinkedValue, writeLinkedData
} from '../scripts/quest-reputation.js';

const link = { itemName: 'Status', itemType: 'feature', field: '' };

// 1. Normalização do vínculo: nome com espaço some; sem nome não há vínculo.
{
  const [a, b] = normalizeFactions([
    { id: 'f1', name: 'Camarilla', min: 0, max: 5, link: { itemName: '  Status  ', itemType: 'feature', field: 'points' } },
    { id: 'f2', name: 'Sabbat', link: { itemName: '   ' } }
  ]);
  assert.deepEqual(a.link, { itemName: 'Status', itemType: 'feature', field: 'points', source: '' });
  assert.equal(b.link, null);
  assert.equal(normalizeLink(undefined), null);
}

// 3. readLinkedValue: campo explícito, automático, { value } e string numérica.
{
  assert.deepEqual(readLinkedValue({ data: { points: 3 } }, link), { path: 'points', value: 3 });
  assert.deepEqual(readLinkedValue({ data: JSON.stringify({ points: { value: 2 } }) }, link), { path: 'points.value', value: 2 });
  assert.deepEqual(readLinkedValue({ data: { points: '4' } }, link), { path: 'points', value: 4 });
  assert.deepEqual(readLinkedValue({ data: { rank: 1, points: 2 } }, link), { path: 'points', value: 2 }, 'points vem antes de rank');
  assert.deepEqual(readLinkedValue({ data: { points: 4, dots: 2 } }, { itemName: 'x', field: 'dots' }), { path: 'dots', value: 2 });
  assert.equal(readLinkedValue({ data: { name: 'x' } }, link), null);
  assert.equal(readLinkedValue({ data: { points: 3 } }, null), null);
}

// 4. writeLinkedData: devolve um objeto novo, sem mexer no item original.
{
  const item = { data: { points: 3, other: 1 } };
  const out = writeLinkedData(item, link, 4);
  assert.deepEqual(out, { points: 4, other: 1 });
  assert.equal(item.data.points, 3, 'item original intacto');
  assert.deepEqual(writeLinkedData({ data: { points: { value: 2 } } }, link, 5), { points: { value: 5 } });
  assert.deepEqual(writeLinkedData({ data: '{"points":1}' }, link, 2), { points: 2 });
  assert.deepEqual(writeLinkedData({ data: {} }, link, 5), {}, 'sem campo numérico, os dados ficam como estão');
}

// 5. Pontos para subir: 10 pontos = 1 nível; sobra continua; negativo desce; respeita a escala.
{
  const status = { id: 'st', min: -5, max: 5, pointsPerLevel: 10 };
  assert.deepEqual(addReputationPoints(0, 0, 3, status), { level: 0, progress: 3 });
  assert.deepEqual(addReputationPoints(0, 8, 5, status), { level: 1, progress: 3 });
  assert.deepEqual(addReputationPoints(1, 2, -5, status), { level: 0, progress: 7 });
  assert.deepEqual(addReputationPoints(5, 4, 30, status), { level: 5, progress: 0 }, 'no topo não acumula');
  assert.deepEqual(addReputationPoints(-5, 0, -3, status), { level: -5, progress: 0 }, 'no fundo não acumula');
  assert.deepEqual(addReputationPoints(2, 0, 1, { id: 'x', min: 0, max: 5 }), { level: 3, progress: 0 }, 'sem pontos: cada ponto é nível');
  const out = applyReputationDeltas({}, ['a'], [{ factionId: 'st', amount: 12 }], [status], {});
  assert.deepEqual(out, { reputation: { a: { st: 1 } }, progress: { a: { st: 2 } } });
}

// 6. Plano da ficha: o addon só escreve; cópia por facção; cada nível negativo tem o seu defeito.
{
  const faction = normalizeFactions([{
    id: 'cam', name: 'Camarilla', min: -5, max: 5,
    link: { itemName: 'Status', itemType: 'feature', source: 'Library:world/p/st' },
    negatives: [
      { itemName: 'Suspeito', itemType: 'feature', source: 'Library:world/p/s1' },
      { itemName: 'Rejeitado', itemType: 'feature', source: 'Library:world/p/s2' }
    ]
  }])[0];
  const mine = (sign, points, id) => ({ id, name: 'x', data: { points, [FACTION_ITEM_FLAG]: factionItemKey('cam', sign) } });
  const ops = (plan) => plan.map((op) => [op.op, op.sign, op.value ?? null]);
  const generic = { id: 'g', name: 'Status', type: 'wod5e.feature', data: { points: 3 } };
  assert.deepEqual(factionItemPlan([generic], faction, 0), [], 'nível 0 sem item: nada criado; o Status genérico não é tocado');
  assert.deepEqual(ops(factionItemPlan([generic], faction, 2)), [['create', '+', 2]]);
  assert.deepEqual(ops(factionItemPlan([mine('+', 2, 'p')], faction, 3)), [['update', '+', 3]]);
  assert.deepEqual(factionItemPlan([mine('+', 3, 'p')], faction, 3), [], 'valor igual: nada');
  assert.deepEqual(ops(factionItemPlan([mine('+', 1, 'p')], faction, 0)), [['update', '+', 0]], 'volta a 0 sem sumir');
  assert.deepEqual(ops(factionItemPlan([mine('+', 1, 'p')], faction, -1)), [['delete', '+', null], ['create', '-1', 1]]);
  assert.deepEqual(ops(factionItemPlan([mine('-1', 1, 'n')], faction, -2)), [['delete', '-1', null], ['create', '-2', 2]], 'troca de defeito');
  assert.deepEqual(ops(factionItemPlan([mine('-2', 2, 'n')], faction, -4)), [['update', '-2', 4]], 'além do último, fica o último');
  assert.deepEqual(ops(factionItemPlan([mine('-1', 1, 'n')], faction, 1)), [['create', '+', 1], ['delete', '-1', null]]);
  assert.deepEqual(normalizeFactions([{ id: 'x', linkNegative: { itemName: 'Velho' } }])[0].negatives.map((l) => l.itemName), ['Velho'], 'formato antigo vira lista');
  assert.deepEqual(factionItemPlan([], { ...faction, link: { ...faction.link, source: '' } }, 2), [], 'vínculo sem modelo: não cria');
  assert.deepEqual([-1, -2, -9, 0, 3].map((level) => factionTierName(faction, level)), ['Suspeito', 'Rejeitado', 'Rejeitado', '', 'Status']);
}

console.log('verify-faction-link: ok');
