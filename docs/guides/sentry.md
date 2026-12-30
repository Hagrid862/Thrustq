# Sentry integration

A Sentry alert makes an issue ([#707](https://github.com/Hagrid862/Thrustq/issues/707)). It uses the webhook of a Sentry **internal integration**, which any Sentry organisation can make for itself: nothing is installed or approved, and Thrustq never calls Sentry.

## Set it up

Only an owner of the workspace can.

1. In Thrustq, open the workspace menu, then **Settings**, then **Integrations**. Under **Sentry**, choose the project issues are made in, leave the client secret empty and press **Connect Sentry**. Copy the **Sentry webhook URL**.
2. In Sentry, open **Settings → Developer Settings → Custom Integrations → Create New Integration → Internal Integration**. Give it a name, paste the URL into **Webhook URL**, turn **Alert Rule Action** on (Sentry asks for the URL first) and save. Copy its **Client Secret**.
3. Back in Thrustq, paste the secret into **Client secret** and press **Save Sentry settings**. Nothing is accepted before this.
4. In an alert rule of your Sentry project (**Alerts → Create Alert → Issues**), add the action **Send a notification via** and pick your integration.

To make an issue for every new Sentry issue without a rule, also give the integration **Issue & Event: Read** and tick **issue** under its webhooks.

One workspace has one connection, to one project. The URL can be given to several Sentry projects of the integration's organisation.

## What it makes

- One issue for one Sentry issue, however often it alerts. It stays one after the Thrustq issue is closed; a new one is made only if that issue is permanently deleted.
- The title is the error's title. The description has a link to Sentry and, in a code block, the level, the place in the code and the alert rule. The text of an error is written by whoever caused it, so none of it is read as Markdown: it can mention nobody and hide no link.
- The issue is in **Backlog**, created by the owner who entered the secret. It is an ordinary issue: it notifies, syncs and reaches webhooks as any other.
- Nothing is made in an archived project; the Integrations page says to choose another one. Metric alerts, resolves and the other events are accepted and ignored. Resolving the issue in Thrustq does nothing in Sentry.

## The endpoint

`POST /api/integrations/sentry/{integrationId}/webhook` is public: the signature is the only proof.

- `Sentry-Hook-Signature` (HMAC-SHA256 of the raw body with the client secret) is checked in constant time. A wrong signature, an unknown integration and one without a secret answer the same `401`.
- A body over 5 MB is refused. At most 60 signed deliveries a minute, and after 30 bad ones in 15 minutes from one address further bad ones get `429`.
- A signed delivery is answered `200 {"status":"ok"}` whatever it holds, so the answer says nothing of the workspace.
- Once the owner who entered the secret is no longer an owner, deliveries get `403` until an owner enters a secret again. Make a new one in Sentry first: the former owner may know the old one.
- The secret is stored encrypted (AES-256-GCM), with a key derived from `SIGN_IN_CODE_SECRET`, and is never answered.
