// Read-only, kept only to migrate worlds saved by 0.2.1. The state now lives in the module
// settings; on the first load the GM's client copies it from this table into them.
// LoomVTT versions that no longer run addon core.js simply skip this file.

const TABLE = 'loom_achievement_world_state';

function parse(json) {
  if (!json) return null;
  try { return JSON.parse(json); } catch { return null; }
}

export default function init(ctx) {
  const { Router, registerRoutes, logger } = ctx;
  const router = Router();

  router.get('/state', async (req, res) => {
    try {
      const worldId = String(req.auth?.worldId || req.query.worldId || '');
      if (!worldId) return res.status(400).json({ error: 'worldId required' });
      const rows = ctx.db(TABLE);
      if (!(await rows.client.schemaBuilder().hasTable(TABLE))) return res.json({ state: null, trigger: null });
      const row = await rows.where({ world_id: worldId }).first();
      res.json({ state: parse(row?.state_json), trigger: parse(row?.trigger_json) });
    } catch (error) {
      logger.error('Failed to read legacy state', { error: error.message });
      res.status(500).json({ error: 'Failed to read state' });
    }
  });

  registerRoutes(router);
}
