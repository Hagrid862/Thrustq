# Webhooks: what Thrustq sends and how to check it

> Issue: [#443](https://github.com/Hagrid862/Thrustq/issues/443) (delivery), after [#440](https://github.com/Hagrid862/Thrustq/issues/440) (management); rate limits, pausing, `actor` and `seq` in [#584](https://github.com/Hagrid862/Thrustq/issues/584); events beyond issues and comments in [#713](https://github.com/Hagrid862/Thrustq/issues/713). Part of the epic [#56](https://github.com/Hagrid862/Thrustq/issues/56). Product rules: decisions P12 to P14 of the [post-MVP roadmap](../roadmap-post-mvp.md#decisions). The code is `apps/api/src/webhook/`. How to make, change and rotate a webhook is in the [API guide](api.md#webhooks); what the operator sets is in the [setup guide](setup.md#webhooks).

A webhook makes Thrustq send an HTTPS `POST` to an address of yours when something happens in the workspace, or in one team. This page is for the person who writes the receiver: the request, how to prove it came from Thrustq, what happens when your receiver is down, and what Thrustq refuses to call.

## Slack, Discord and Microsoft Teams

A webhook can post a short message to a chat channel instead of the signed JSON ([#707](https://github.com/Hagrid862/Thrustq/issues/707)). Choose the **Format** when you create it; it can't be changed later.

| Format | The URL to paste |
| --- | --- |
| Slack | The **incoming webhook** URL of a Slack app (*api.slack.com/apps → your app → Incoming Webhooks*) |
| Discord | **Channel settings → Integrations → Webhooks → Copy webhook URL** |
| Teams | A **Workflows** webhook of a channel (*⋯ → Workflows → Post to a channel when a webhook request is received*) |

A message says who did what, names the issue (or the document, project, initiative or cycle) with a link to it, and quotes a new or edited comment or update (up to 280 characters). A deletion names nothing: a deleted issue is its key, anything else only its kind. Nobody is pinged by it. Delivery, retries, the log and the address rules are those of every webhook. A chat service checks no signature, so there is no secret to copy.

- **The URL is a secret** (whoever has it can post to your channel). It is shown this once; afterwards only the server, the last 4 characters and a fingerprint (which changes whenever the URL does) are. To replace it, edit the webhook and enter the new one.
- **Private projects are left out** unless you tick **Include private projects**: everyone in the channel reads the message, not only those who can see the project. It is checked when the message is sent, so an issue moved into a private project stops being named. For the events [beyond issues](#beyond-issues-and-comments), what is in a private **team** (its cycles, its documents and its projects) is left out the same way.
- A webhook of one team posts only that team's events. The move that takes an issue out of the team posts nothing.

The rest of this page is about the JSON format.

## The events

| `type` | When | `data` |
| --- | --- | --- |
| `issue.created` | An issue was made | `{ "issue" }` |
| `issue.updated` | A field of an issue changed: title, description, status, priority, assignee, due date, parent, cycle, milestone, a label added or removed (a cycle rollover too) | `{ "issue", "changes" }` |
| `issue.moved` | An issue was moved to another project | `{ "issue", "moved": { "from", "to" } }` |
| `issue.deleted` | An issue was moved to the trash | `{ "issue": { "id", "key" } }` |
| `comment.created` | A comment was written | `{ "comment", "issue" }` |
| `comment.updated` | A comment was edited, or its thread was resolved or reopened | `{ "comment", "issue" }` |
| `comment.deleted` | A comment was deleted | `{ "comment": { "id", "issue_id" }, "issue" }` |

A webhook asks for the events it wants (at least one) and gets only those. Relations between issues are not events, and neither are emoji reactions on issues and their comments: `data.issue` and `data.comment` carry the [reactions](api.md#threads-and-reactions) there are when the request is made.

### Beyond issues and comments

`data` holds one row under the name before the dot (`{ "milestone": { … } }` for `milestone.created`), as the [API](api.md#everything-around-issues) gives it, read when the request is made. A `.deleted` event holds only its `id`.

| `type` | `created` | `updated` | `deleted` |
| --- | --- | --- | --- |
| `project.*` | (no event) | Its name, overview, access or archive changed | (no event) |
| `milestone.*` | Made | Name, description or target date | Deleted |
| `project_update.*` | Posted | Edited | Deleted |
| `project_update_comment.*` | Written | Edited | Deleted, also with its update |
| `initiative.*` | Made | Edited, or its owner left the workspace | Deleted |
| `initiative_update.*` | Posted | Edited | Deleted, also with its initiative |
| `document.*` | Made | Title or text changed, moved, or restored from the trash | Moved to the trash |
| `document_comment.*` | Written | Edited, resolved, reopened or reacted to | Deleted (not when its document goes to the trash) |
| `cycle.*` | Made, by hand or by the team's schedule | Name, description or dates changed, or ended | Deleted |

These are read from the change log, not from a history of the row: two edits made within a few seconds can arrive as one `updated`, which shows the latest. A reaction or a new icon on a document is not an event. There are no events for templates, saved views, labels, files, team statuses, or the projects of an initiative.

Every request body is one JSON object:

```json
{
  "id": "0193f5c2-8a41-7b3e-9d0f-6c1e4a7b2d35",
  "type": "issue.updated",
  "created_at": "2026-12-16T12:00:00.000Z",
  "workspace_id": "0193f5b0-0000-7000-8000-000000000001",
  "seq": 48213,
  "actor": { "id": "0193f5b1-0000-7000-8000-000000000002", "name": "Ada" },
  "data": {
    "issue": { "id": "…", "key": "WEB-42", "title": "Filter chips", "status": "in_progress", "…": "…" },
    "changes": [{
      "field": "status", "from": "in_progress", "to": "in_progress",
      "from_status_id": "…", "from_status_name": "In Progress", "to_status_id": "…", "to_status_name": "In testing"
    }]
  }
}
```

- `id` is the id of the **event**: the same in every attempt to deliver it, and the same for every webhook that receives it. **Deduplicate on it.** Delivery is *at least once*: a request that your receiver answered but Thrustq did not get the answer to is sent again.
- `created_at` is when the change happened (not when this attempt was made). **Ordering is not guaranteed:** a retry of one event arrives after the events that followed it.
- `seq` is the number of the change in the workspace: it grows with every change, in the order the changes were saved. If you need the order, sort by `seq`; of two events about one issue, the higher one is the later. **Gaps are normal** (most changes are no event of yours), so a gap does not mean you missed one. It is missing from a `ping`, and from an event that was already waiting when this field was added.
- `actor` is who made the change: the `id` and `name` (which can be `null`) of the account. It is missing from a `ping`. Of the events [beyond issues and comments](#beyond-issues-and-comments), only `project_update.created`, `project_update_comment.created`, `initiative.created`, `initiative_update.created`, `document.created` and `document_comment.created` have it: the others' rows don't say who changed them. A change that Thrustq makes by itself names the person behind it: a cycle rollover, the person who last saved the team's cycle settings; an unassignment, the person who took the access away. **A receiver that writes back must not react to its own writes**, or it loops: give the agent an account of its own, with a token of that account, and ignore events whose `actor.id` is that account's (`GET /api/auth/me` says which it is). A token acts as its owner, so the changes made with your own token can't be told from the ones you make yourself.
- `data.issue` and `data.comment` are the shapes of the [issue API](api.md) (`GET /api/issues/{idOrKey}` and a comment of its list), read **when the request is made**, so they show the state at that moment, which can be later than the event: an `issue.updated` for a status change sent after another change shows both. `data.issue` of `comment.*` is the summary (no description, sub-issues or relations).
- `changes` of `issue.updated` says which field the event is about, from the entry of the issue's Activity: `{ "field": "status" | "priority" | "title" | "due_date" | "estimate" | "parent", "from", "to" }`, a status change also names the [team's status](../product/statuses.md) on each side as `from_status_id`, `from_status_name`, `to_status_id` and `to_status_name` (`from` and `to` are the categories, which are equal for a change within one; the four are left out for a change made before they were recorded, or of an issue that has since moved to another team), `{ "field": "description", "version" }`, `{ "field": "assignee" | "cycle" | "milestone", "from", "to", "reason" }` (ids of people, cycles and milestones; `reason` is `lost_access`, `moved`, `rollover`, `deleted` or null), `{ "field": "labels", "added" }` or `{ "field": "labels", "removed" }` (a label id), `{ "field": "archived" | "deleted", "from", "to" }` (true or false). Archiving and unarchiving are `archived`; an issue restored from the trash is `{ "field": "deleted", "from": true, "to": false }`. Moving an issue to the trash is `issue.deleted`; nothing else of an issue there is sent, not even what was still waiting about it ([issue lifecycle](../product/issue-lifecycle.md)). One event is one Activity entry, so two changes made together are two events.
- `moved.from` and `moved.to` are the keys the issue had and has (`WEB-42`, `API-7`). Each is `null` when the webhook's owner can not see that project, or, for a webhook of a team, when the project is another team's.

## What is sent, to whom

A webhook acts with the visibility of **the owner who made it** (P12), checked when each request is made, like an API token: an event about an issue in a project that person can not see is **not sent**, and nothing about it is in any other request. Its creator set its address and was shown its secret, so they answer for both, also after another owner takes it over, until somebody else changes the address or rotates the secret. A webhook is turned off if its creator, or the owner who last set its address or its secret, is no longer an owner of the workspace (a demotion, a removal, a departure): owners see every project, so a member's visibility is never used, and the address and the secret are always answered for by a current owner.

A webhook of a **team** gets the events that happened while the issue was in that team's projects, and a move out of the team. Of the events beyond issues it gets those of the team and of its projects: **none of an initiative, or of a document of the whole workspace**. The team is the one at the time of the event, not at the time it is sent; a document that is moved to another team sends nothing to the team it left. It is checked at **every attempt**, a retry and a redelivery too, against the team the webhook has then:

- an event of another team is not sent;
- a relation to an issue of another team is not in `data.issue.relations`, the other end of a move outside the team is `null`, and so is the old `parent` a move takes away when it is in another team;
- once the issue has **left the team**, an event that waited about it is **not sent** (`Not sent: it has left the webhook’s team` in the log, `skipped:left_team`). The move that took it out is still sent, with `data.issue` only `{ "id", "key" }` (the last key it had in the team): nothing written since reaches the receiver.

Another owner brings such a webhook back by **turning it on**, and answers for it in place of whoever lost the role: if that was its maker, they become its maker, and from then on it acts with their visibility. (If an owner is its maker again by then, because one took it over or the maker got the role back, the maker stays.) Taking it over alone does not stand in for a former owner who set its address or secret: turning it on does, so it asks also then. They see every project, private ones included, so it sends what it did before, to the same address with the same secret. **Check the address, and rotate the secret, before you turn it on.** The page says so and asks first, and the API requires it: turning such a webhook on is a `409` unless the request has `confirmedUrl`, the address you checked (`{ "enabled": true, "confirmedUrl": "https://…" }`). What happened while it was off is not sent.

## The request

```
POST /your/path HTTP/1.1
Host: hooks.example.com
Content-Type: application/json; charset=utf-8
User-Agent: Thrustq-Webhooks/1
Thrustq-Event: issue.updated
Thrustq-Delivery: 0193f5c2-9b02-7c10-8e44-1f0a5d6e7c88
Thrustq-Signature: t=1766000000,v1=4f1c…e90a
```

| Header | Meaning |
| --- | --- |
| `Thrustq-Event` | The `type` of the event |
| `Thrustq-Delivery` | The id of **the attempt**, as the log lists it. Each new attempt of an event has a new one, but **one attempt can reach you more than once**: after a `429`, which does not use the attempt up, and if Thrustq stops between sending and writing down the answer. Deduplicate on the body's `id`, never on this; use this one to find the attempt in the log |
| `Thrustq-Signature` | `t=<unix seconds>,v1=<hex>`: the time of this attempt, and the signature below |

Answer with any `2xx` within **10 seconds**. A `429` asks Thrustq to [wait](#when-your-receiver-limits-the-rate). Anything else is a failed attempt: another status, a connection that fails, a timeout, a certificate that does not verify, **a redirect** (`3xx` is not followed). Thrustq ignores the body of your answer (it reads at most 64 KiB of it and throws it away), so answer quickly and do the work afterwards.

## Check the signature

The signature is the HMAC-SHA256, in hex, of the string `<t>.<body>` with your webhook's **secret** (the whole `whsec_…` string, as shown once when you made or rotated it) as the key. `t` is the time of the attempt in the header; `<body>` is the **raw bytes of the request body**, not a parsed and re-serialised copy. Check the signature, then check that `t` is recent (five minutes), so a copy of an old request can not be replayed. Compare in constant time. The header can hold several `v1=` values (a later scheme will add `v2=`): accept if any `v1` matches.

```js
import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';

const SECRET = process.env.THRUSTQ_WEBHOOK_SECRET; // whsec_…
const TOLERANCE_SECONDS = 300;

function verify(header, rawBody) {
  const parts = header.split(',').map((part) => part.trim().split('='));
  const t = Number(parts.find(([name]) => name === 't')?.[1]);
  if (!Number.isInteger(t) || Math.abs(Date.now() / 1000 - t) > TOLERANCE_SECONDS) return false;
  const expected = createHmac('sha256', SECRET).update(`${t}.`).update(rawBody).digest();
  return parts
    .filter(([name]) => name === 'v1')
    .some(([, value]) => {
      const given = Buffer.from(value ?? '', 'hex');
      return given.length === expected.length && timingSafeEqual(given, expected);
    });
}

createServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const rawBody = Buffer.concat(chunks); // the bytes as received
  if (!verify(String(request.headers['thrustq-signature'] ?? ''), rawBody)) {
    response.writeHead(401).end();
    return;
  }
  const event = JSON.parse(rawBody.toString('utf8'));
  // Deduplicate on event.id, answer, and do the work afterwards.
  response.writeHead(204).end();
  console.log(event.type, event.id);
}).listen(3000);
```

Test vector, to check your own code: with the secret `whsec_test_secret_not_real`, `t=1700000000` and the body `{"id":"0191f3a0-7d2c-7a31-9a52-5b1d3c9e8f10","type":"issue.created"}`, the signature is `8c6b53cc6fc6c3667b48174c88c28bf9edb9bf8c0d2f134b74c2b0f610fb1a46`.

After you rotate a secret, the old one stops signing **at once**: the next attempt of an event that is being retried is signed with the new one, so change the receiver's copy right after the rotation.

## The test event, redelivery and the log

An owner can send a **test event** from the settings page (**Webhooks** in the workspace menu), and **redeliver** an entry of the log. Both go through the same path as any event: the request is signed, it has the same headers, it is made within about 10 seconds, and it goes through the SSRF guard below on the resolved address.

- **`ping`** is the test event: `Thrustq-Event: ping`, and a body of the same shape with `"type": "ping"` and `"data": { "webhook_id": "…" }`. It holds no workspace data. Answer `2xx` like any other.
- **A redelivery** is the event of a log entry sent again: the **same `id` in the body** (so a receiver that deduplicates on it sees a repeat, as with a retry), a new `Thrustq-Delivery`, and the payload as it is **now**.
- **Neither is retried**, and neither counts toward the 20 events in a row that turn the webhook off. At most 10 of them a minute for one webhook.
- **The log** on the page shows the last 50 attempts of a webhook: the event, the result (`Delivered (200)`, `Failed: status 500`, `Failed: no answer in 10 seconds`, `Failed: address not allowed`, `Not sent: …`, `Waiting: the receiver asked to slow down`), how long the receiver took and when. It keeps no body, signature or secret, and nothing your receiver answered. An entry is deleted **30 days** after it was made, so an older event can not be redelivered. The routes are in the [API guide](api.md#the-delivery-log-the-test-event-and-redelivery).

## Retries

An event is tried up to **8 times over about 24 hours**. The schedule is fixed (no jitter), counted from the moment the previous attempt failed:

| Attempt | When | After the previous failure |
| --- | --- | --- |
| 1 | As soon as the event is read from the change log (a few seconds) | |
| 2 | | 1 minute |
| 3 | | 5 minutes |
| 4 | | 30 minutes |
| 5 | | 2 hours |
| 6 | | 5 hours |
| 7 | | 8 hours |
| 8 | | 8 hours (about 23 h 36 min after the first attempt) |

A `2xx` ends it. After the 8th failure the event is given up: it is not sent again, and there is no replay (read what you missed from the [issue API](api.md)). **After 20 events in a row are given up, the webhook is turned off** (`enabled: false`, with `disabledReason`), and the workspace's owners get an email naming the host (not the whole address). An event that is delivered, even on its last attempt, starts the count again. An owner turns the webhook back on with `PATCH /api/webhooks/{id}` `{ "enabled": true }`: it then sends what happens **from then on**; what happened while it was off is not sent, and what was waiting when the server turned it off is given up.

The server also turns a webhook off, with a reason and an email to the owners, when its creator, or the owner who last set its address or secret, is no longer an owner of the workspace, or when its secret can not be read any more (the operator changed `SIGN_IN_CODE_SECRET`: rotate the secret, then turn it on).

## When your receiver limits the rate

Answer `429 Too Many Requests` when you get more than you can take. It is not a failed attempt: it uses up none of the 8, and does not count toward the 20 events given up. **The whole webhook waits**, then sends the same attempt again (and the rest after it). How long:

- what `Retry-After` says (seconds, or an HTTP date), from 1 second to 1 hour;
- without it, 30 seconds, and about twice as long each time while you keep answering `429`, up to 1 hour.

Waiting ends at the next run of the delivery job, so add up to 10 seconds. **Any other answer ends the count.** A receiver that answers nothing but `429` for **24 hours** is treated as failing: from then on each `429` is a failed attempt of the schedule above, and **the waits still apply**. Events are then given up, and after 20 in a row the webhook is turned off; with long waits and a long queue that takes days, and an entry is deleted 30 days after it was made. The 24 hours start again when nothing is waiting to be sent. `Retry-After` on any other status is ignored. A test event or a redelivery that gets a `429` is simply failed (it is one attempt), and either is sent even while the webhook waits.

## Pausing a webhook

An owner who turns a webhook off (`{ "enabled": false }`) **pauses** it. What was already waiting to be sent, retries included, is kept, and is sent when it is turned on again, to the address and with the secret the webhook has **then**. **What happens while it is off is not sent.** Giving a webhook another team (not the whole workspace) drops what was waiting, paused or not (`skipped:team_changed`). A waiting entry is deleted with the rest of the log, 30 days after it was made. It is not kept when another owner [takes over](#what-is-sent-to-whom) a webhook whose maker, or whoever set its address or secret, is no longer an owner.

## Sending several webhooks

Thrustq sends one request at a time **per webhook** (the next event waits for the answer to the last), and several webhooks at once. A backlog is sent without pauses. A receiver whose last request took **2 seconds or more** shares its turn with the other slow ones, one request at a time, so it delays them and not the fast ones: answer quickly and do the work afterwards. Events are queued from the change log after the change is committed, never inside the request of the person who made it, so a slow receiver can not slow down anyone's work.

## Which addresses Thrustq will call (the SSRF guard)

An address with a username or a password in it (`https://user:pw@host`) is refused when the webhook is saved: check the signature to know a request is ours.

The address of a webhook is typed by a person, and the request is made from inside Thrustq's network. So at **every attempt** (not only when the webhook is saved):

1. The host is resolved, and **every** address it resolves to must be a public one. One private address among public ones refuses the name.
2. The request is made **to the address that was checked**, not to the name, so the name can not be resolved a second time to something else (DNS rebinding). The `Host` header and the certificate check still use the name.
3. A redirect is **never followed**.
4. `https` only in production (a development server also accepts `http://localhost`).

Refused, for IPv4 and IPv6: `localhost` and names that end in `.localhost`, `.local`, `.localdomain`, `.home.arpa` and `.internal` (Railway's `*.railway.internal`); loopback (`127.0.0.0/8`, `::1`); private ranges (`10/8`, `172.16/12`, `192.168/16`); link-local (`169.254/16`, which holds the cloud metadata service `169.254.169.254`, and `fe80::/10`); carrier-grade NAT (`100.64/10`); `0/8`, `192.0.0/24`, `192.0.2/24`, `192.88.99/24`, `198.18/15`, `198.51.100/24`, `203.0.113/24`; multicast and reserved (`224/4`, `240/4`, `ff00::/8`); IPv6 unique local (`fc00::/7`, which is also Railway's private network `fd12::/16`); and for IPv6 everything outside `2000::/3`, so also `::`, IPv4-compatible and NAT64 (`64:ff9b::/96`) addresses, plus documentation, Teredo (`2001::/32`) and 6to4 (`2002::/16`) ranges. An IPv4 address written as IPv6 (`::ffff:127.0.0.1`, `::ffff:7f00:1`) is read as the IPv4 address it holds. IP addresses written in other ways (`2130706433`, `0x7f.1`, `0177.0.0.1`) are the same address after parsing and are refused the same.

A refused attempt is a failed attempt (it is retried by the schedule, in case the name has been fixed). Any port of a public address is allowed. The delivery log keeps only a fixed reason for a failure (`blocked:address_not_allowed`, `http_500`, `timeout`, `connection_refused`, `tls_error`, …), never a message from the network, a signature, the secret, or what your receiver answered.
