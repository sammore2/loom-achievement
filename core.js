// Server side of Loom Achievements & Quests.
// LoomVTT 3.2.5+ calls the default export with the addon context (db, registerRoutes, Router, logger).
// The state lives in the active world's database, in the addon's own table.

const TABLE = 'loom_achievement_world_state';

function isGM(req) {
  return req.auth?.admin === true || req.auth?.isGM === true || Number(req.auth?.userRole) >= 4;
}

function parse(json) {
  if (!json) return null;
  try { return JSON.parse(json); } catch { return null; }
}

export default async function init(ctx) {
  const { Router, registerRoutes, logger } = ctx;
  let ready = null;

  // Created lazily: the engine has no "world database is ready" hook.
  const table = async () => {
    const db = ctx.db;
    ready ??= (async () => {
      if (!(await db.schema.hasTable(TABLE))) {
        await db.schema.createTable(TABLE, (t) => {
          t.string('world_id').primary();
          t.text('state_json').notNullable().defaultTo('{}');
          t.text('trigger_json');
          t.bigInteger('updated_at').notNullable();
        });
      }
    })().catch((error) => { ready = null; throw error; });
    await ready;
    return db(TABLE);
  };

  const upsert = async (worldId, fields) => {
    const rows = await table();
    const row = { world_id: worldId, updated_at: Date.now(), ...fields };
    await rows.insert({ state_json: '{}', ...row }).onConflict('world_id').merge(Object.keys(row));
  };

  const router = Router();

  router.get('/state', async (req, res) => {
    try {
      const worldId = String(req.auth?.worldId || req.query.worldId || '');
      if (!worldId) return res.status(400).json({ error: 'worldId required' });
      const row = await (await table()).where({ world_id: worldId }).first();
      res.json({ state: parse(row?.state_json), trigger: parse(row?.trigger_json) });
    } catch (error) {
      logger.error('Failed to read state', { error: error.message });
      res.status(500).json({ error: 'Failed to read state' });
    }
  });

  router.put('/state', async (req, res) => {
    try {
      if (!isGM(req)) return res.status(403).json({ error: 'GM required' });
      const worldId = String(req.auth?.worldId || req.body?.worldId || '');
      if (!worldId) return res.status(400).json({ error: 'worldId required' });
      await upsert(worldId, { state_json: JSON.stringify(req.body?.state ?? {}) });
      res.json({ ok: true });
    } catch (error) {
      logger.error('Failed to save state', { error: error.message });
      res.status(500).json({ error: 'Failed to save state' });
    }
  });

  router.put('/trigger', async (req, res) => {
    try {
      if (!isGM(req)) return res.status(403).json({ error: 'GM required' });
      const worldId = String(req.auth?.worldId || req.body?.worldId || '');
      if (!worldId) return res.status(400).json({ error: 'worldId required' });
      await upsert(worldId, { trigger_json: JSON.stringify(req.body?.trigger ?? {}) });
      res.json({ ok: true });
    } catch (error) {
      logger.error('Failed to save trigger', { error: error.message });
      res.status(500).json({ error: 'Failed to save trigger' });
    }
  });

  registerRoutes(router);
}
