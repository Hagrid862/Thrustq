// The write path. Both engines use it: PowerSync uploads go to our backend too.
import pg from 'pg';

export const pool = new pg.Pool({ connectionString: 'postgresql://postgres:spike@127.0.0.1:54329/app' });

export type Mutation =
  | { id: string; name: 'issue.set_status'; args: { issueId: string; status: string } }
  | { id: string; name: 'issue.move'; args: { issueId: string; toProject: string } };

async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('begin');
    const out = await fn(c);
    await c.query('commit');
    return out;
  } catch (e) {
    await c.query('rollback');
    throw e;
  } finally {
    c.release();
  }
}

const canSee = async (c: pg.PoolClient, userId: string, projectId: string) =>
  (await c.query('select 1 from visible_project where user_id = $1 and project_id = $2', [userId, projectId])).rowCount === 1;

// The row lock on the counter orders writes, so a puller can't skip a change.
const log = (c: pg.PoolClient, entity: string, id: string, projectId: string) =>
  c.query(
    `with next as (update counter set seq = seq + 1 where id = 1 returning seq)
     insert into change select seq, $1, $2, $3 from next`,
    [entity, id, projectId],
  );

async function addActivity(c: pg.PoolClient, a: { id: string; issueId: string; projectId: string; actor: string; kind: string; detail?: string }) {
  await c.query('insert into activity values ($1,$2,$3,$4,$5,$6)', [a.id, a.issueId, a.projectId, a.actor, a.kind, a.detail ?? null]);
  await log(c, 'activity', a.id, a.projectId);
}

export function apply(userId: string, clientId: string, m: Mutation): Promise<'applied' | 'rejected'> {
  return tx(async (c) => {
    await c.query('select seq from counter where id = 1 for update');
    const seen = await c.query('select result from applied_mutation where client_id = $1 and mutation_id = $2', [clientId, m.id]);
    if (seen.rowCount) return seen.rows[0].result;

    const issue = (await c.query('select * from issue where id = $1', [m.args.issueId])).rows[0];
    let result: 'applied' | 'rejected' = 'rejected';
    if (issue && (await canSee(c, userId, issue.project_id))) {
      if (m.name === 'issue.set_status') {
        await c.query('update issue set status = $2 where id = $1', [issue.id, m.args.status]);
        await log(c, 'issue', issue.id, issue.project_id);
        await addActivity(c, { id: m.id, issueId: issue.id, projectId: issue.project_id, actor: userId, kind: 'status', detail: m.args.status });
        result = 'applied';
      } else if (await canSee(c, userId, m.args.toProject)) {
        await move(c, userId, m.id, issue, m.args.toProject);
        result = 'applied';
      }
    }
    await c.query('insert into applied_mutation values ($1,$2,$3)', [clientId, m.id, result]);
    return result;
  });
}

async function move(c: pg.PoolClient, userId: string, mutationId: string, issue: { id: string; project_id: string }, to: string) {
  const from = issue.project_id;
  await c.query('update issue set project_id = $2 where id = $1', [issue.id, to]);
  await log(c, 'issue', issue.id, from);
  await log(c, 'issue', issue.id, to);
  // History follows the issue. "moved_out" entries stay in the project they describe.
  const history = await c.query(`update activity set project_id = $2 where issue_id = $1 and kind <> 'moved_out' returning id`, [issue.id, to]);
  for (const { id } of history.rows) {
    await c.query('update activity_ref set project_id = $2 where id = $1', [id, to]);
    await log(c, 'activity', id, from);
    await log(c, 'activity', id, to);
  }
  for (const [kind, here, there] of [['moved_out', from, to], ['moved_in', to, from]]) {
    const id = `${mutationId}:${kind}`;
    await c.query('insert into activity_ref values ($1,$2,$3)', [id, here, there]);
    await addActivity(c, { id, issueId: issue.id, projectId: here, actor: userId, kind });
  }
}

export const removeFromProject = (userId: string, projectId: string) =>
  tx((c) => c.query('delete from project_member where user_id = $1 and project_id = $2', [userId, projectId]));

export async function seed() {
  await tx(async (c) => {
    for (const t of ['activity_ref', 'activity', 'issue', 'project_member', 'project', 'team_member', 'change', 'applied_mutation'])
      await c.query(`delete from ${t}`);
    await c.query('update counter set seq = 0');
    for (const u of ['owner', 'ana', 'ben']) await c.query('insert into team_member values ($1,$2,$3)', [`t1:${u}`, 't1', u]);
    await c.query(`insert into project values ('PUB','t1','public'), ('SEC','t1','private')`);
    for (const u of ['owner', 'ana']) await c.query('insert into project_member values ($1,$2,$3)', [`SEC:${u}`, 'SEC', u]);
    for (const [id, p, title] of [['iss-1', 'PUB', 'Fix sign-in'], ['iss-2', 'SEC', 'SEC roadmap']]) {
      await c.query(`insert into issue values ($1,$2,$3,'todo')`, [id, p, title]);
      await log(c, 'issue', id, p);
    }
  });
}
