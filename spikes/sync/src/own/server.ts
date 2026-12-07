// Own protocol, server side: pull filtered by access, push of named mutations.
import { createServer } from 'node:http';
import { apply, pool, type Mutation } from '../backend.ts';

export async function pull(userId: string, cursor: number, held: string[]) {
  const c = await pool.connect();
  try {
    // One snapshot for visibility, changes, rows and the new cursor.
    await c.query('begin isolation level repeatable read read only');
    const visible: string[] = (await c.query('select project_id from visible_project where user_id = $1', [userId])).rows.map((r) => r.project_id);
    const purge = held.filter((p) => !visible.includes(p));
    const bootstrap = visible.filter((p) => !held.includes(p));
    const known = visible.filter((p) => held.includes(p));
    const next = Number((await c.query('select seq from counter where id = 1')).rows[0].seq);

    const changed = (await c.query('select distinct entity, entity_id from change where seq > $1 and project_id = any($2)', [cursor, known])).rows;
    const ids = (entity: string) => changed.filter((r) => r.entity === entity).map((r) => r.entity_id);

    const issues = (await c.query(
      'select id, project_id, title, status from issue where project_id = any($1) or (id = any($2) and project_id = any($3))',
      [bootstrap, ids('issue'), visible],
    )).rows;
    // The other project of a move is included only if the viewer can see it.
    const activity = (await c.query(
      `select a.id, a.issue_id, a.project_id, a.actor_id, a.kind, a.detail,
              case when r.other_project_id = any($3) then r.other_project_id end as other_project_id
       from activity a left join activity_ref r on r.id = a.id
       where a.project_id = any($3) and (a.project_id = any($1) or a.id = any($2) or r.other_project_id = any($1))`,
      [bootstrap, ids('activity'), visible],
    )).rows;

    // Changed, but no longer visible: tell the client to drop it. Only the ID goes out.
    const gone = (entity: string, rows: { id: string }[]) => ids(entity).filter((id) => !rows.some((r) => r.id === id));
    await c.query('commit');
    return { cursor: next, projects: visible, purge, issues, activity, deleted: { issues: gone('issue', issues), activity: gone('activity', activity) } };
  } finally {
    c.release();
  }
}

export function startServer(port: number) {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url!, 'http://spike');
      const userId = String(req.headers['x-user']); // stands in for the session cookie
      let out: unknown;
      if (url.pathname === '/pull') {
        out = await pull(userId, Number(url.searchParams.get('cursor')), url.searchParams.get('held')?.split(',').filter(Boolean) ?? []);
      } else {
        let body = '';
        for await (const chunk of req) body += chunk;
        const { clientId, mutations } = JSON.parse(body) as { clientId: string; mutations: Mutation[] };
        out = [];
        for (const m of mutations) (out as string[]).push(await apply(userId, clientId, m));
      }
      res.end(JSON.stringify(out));
    } catch (e) {
      res.writeHead(500).end(String(e));
    }
  });
  return new Promise<typeof server>((ok) => server.listen(port, '127.0.0.1', () => ok(server)));
}
