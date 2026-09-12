import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Database } from '../db.js';
import { ApiError } from '../errors.js';

const id = z.string().regex(/^\d+$/);
const listName = z.string().trim().min(1).max(40);

export async function collectionRoutes(app: FastifyInstance, db: Database) {
  app.get('/lists', async () => {
    const result = await db.query(`
      SELECT l.id, l.name, l.system_key, count(s.id)::int AS item_count
      FROM lists l LEFT JOIN saved_items s ON s.list_id = l.id
      GROUP BY l.id ORDER BY l.id`);
    return { lists: result.rows.map(row => ({ id: String(row.id), name: row.name,
      systemKey: row.system_key, itemCount: row.item_count })) };
  });

  app.post('/lists', async (request, reply) => {
    const { name } = z.object({ name: listName }).strict().parse(request.body);
    try {
      const result = await db.query('INSERT INTO lists (name) VALUES ($1) RETURNING id, name', [name]);
      return reply.code(201).send({ list: { id: String(result.rows[0]!.id), name, systemKey: null, itemCount: 0 } });
    } catch (error) {
      if ((error as { code?: string }).code === '23505') throw new ApiError(409, 'LIST_EXISTS', 'A list with this name already exists');
      throw error;
    }
  });

  app.delete('/lists/:id', async (request, reply) => {
    const listId = id.parse((request.params as { id: string }).id);
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query('SELECT system_key FROM lists WHERE id = $1 FOR UPDATE', [listId]);
      if (!result.rows[0]) throw new ApiError(404, 'LIST_NOT_FOUND', 'List not found');
      if (result.rows[0].system_key) throw new ApiError(409, 'SYSTEM_LIST', 'Built-in lists cannot be deleted');
      await client.query('UPDATE saved_items SET list_id = 1, updated_at = now() WHERE list_id = $1', [listId]);
      await client.query('DELETE FROM lists WHERE id = $1', [listId]);
      await client.query('COMMIT');
      return reply.code(204).send();
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  });

  app.get('/tags', async (request) => {
    const { query } = z.object({ query: z.string().trim().max(100).default('') }).strict().parse(request.query);
    const result = await db.query(`
      SELECT t.id, t.name, count(sit.saved_item_id)::int AS item_count
      FROM tags t JOIN saved_item_tags sit ON sit.tag_id = t.id
      WHERE t.normalized_name LIKE '%' || lower($1) || '%'
      GROUP BY t.id
      ORDER BY CASE WHEN t.normalized_name LIKE lower($1) || '%' THEN 0 ELSE 1 END,
        item_count DESC, t.name ASC`, [query]);
    return { tags: result.rows.map(row => ({ id: String(row.id), name: row.name, itemCount: row.item_count })) };
  });

  app.get('/platforms', async () => {
    const result = await db.query(`SELECT platform, count(*)::int AS item_count FROM saved_items
      WHERE platform IS NOT NULL GROUP BY platform ORDER BY platform`);
    return { platforms: result.rows.map(row => ({ id: row.platform, itemCount: row.item_count })) };
  });
}
