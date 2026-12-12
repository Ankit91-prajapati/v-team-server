// The catalogue of platforms a team can connect. To add a platform, add one entry here:
// the form in the UI is generated from `fields`, and `verify` proves the credentials work before saving.
import { ApiError } from "../utils/helpers";
import { basicAuth, safeFetch } from "./http";

export type Field = {
  key: string;
  label: string;
  type?: "text" | "url" | "password";
  required?: boolean;
  placeholder?: string;
  help?: string;
  secret?: boolean; // the ONE secret field (token / webhook URL). Stored encrypted, never returned.
};

type VerifyResult = { account?: string };

export type Provider = {
  key: string;
  name: string;
  category: "Code" | "Planning" | "Communication" | "Design" | "Automation" | "Calendar";
  description: string;
  docsUrl?: string;
  fields: Field[];
  comingSoon?: boolean;
  canSync?: boolean; // can import issues as tickets
  canNotify?: boolean; // can receive "ticket completed" messages
  verify?: (config: Record<string, string>, secret: string) => Promise<VerifyResult>;
};

const clean = (v?: string) => String(v ?? "").trim().replace(/\/+$/, "");

async function json(res: Response, what: string) {
  const body = await res.json().catch(() => ({}));
  if (res.status === 401 || res.status === 403) throw new ApiError(400, `${what} rejected the credentials (${res.status}). Check the token and its permissions.`);
  if (res.status === 404) throw new ApiError(400, `${what} could not find that resource (404). Check the owner / repository / project name.`);
  if (!res.ok) throw new ApiError(400, `${what} returned ${res.status}${body?.message ? `: ${body.message}` : ""}`);
  return body;
}

export const githubApi = (config) => clean(config.baseUrl) || "https://api.github.com";
export const githubHeaders = (secret) => ({ authorization: `Bearer ${secret}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "veloryn" });

export const PROVIDERS: Provider[] = [
  {
    key: "github",
    name: "GitHub",
    category: "Code",
    description: "Link a repository, import its issues as tickets, and close tickets when issues close.",
    docsUrl: "https://github.com/settings/personal-access-tokens/new",
    canSync: true,
    fields: [
      { key: "owner", label: "Owner (user or organisation)", required: true, placeholder: "acme-inc" },
      { key: "repo", label: "Repository", required: true, placeholder: "payments-api", help: "Just the name, without the owner." },
      { key: "baseUrl", label: "API URL (GitHub Enterprise only)", type: "url", placeholder: "https://github.example.com/api/v3", help: "Leave empty for github.com." },
      { key: "token", label: "Access token", type: "password", required: true, secret: true, placeholder: "github_pat_…", help: "Fine-grained token with read access to Issues and Metadata for this repository." },
    ],
    verify: async (c, token) => {
      const api = githubApi(c);
      const headers = githubHeaders(token);
      const me = await json(await safeFetch(`${api}/user`, { headers }), "GitHub");
      await json(await safeFetch(`${api}/repos/${encodeURIComponent(c.owner)}/${encodeURIComponent(c.repo)}`, { headers }), "GitHub");
      return { account: me.login };
    },
  },
  {
    key: "gitlab",
    name: "GitLab",
    category: "Code",
    description: "Connect a GitLab.com or self-managed project.",
    docsUrl: "https://docs.gitlab.com/user/profile/personal_access_tokens/",
    fields: [
      { key: "baseUrl", label: "GitLab URL", type: "url", placeholder: "https://gitlab.com", help: "Leave empty for gitlab.com." },
      { key: "projectPath", label: "Project path", required: true, placeholder: "group/project" },
      { key: "token", label: "Access token", type: "password", required: true, secret: true, help: "Needs the read_api scope." },
    ],
    verify: async (c, token) => {
      const base = clean(c.baseUrl) || "https://gitlab.com";
      const project = await json(await safeFetch(`${base}/api/v4/projects/${encodeURIComponent(c.projectPath)}`, { headers: { "private-token": token } }), "GitLab");
      return { account: project.path_with_namespace };
    },
  },
  {
    key: "bitbucket",
    name: "Bitbucket",
    category: "Code",
    description: "Connect a Bitbucket Cloud repository.",
    docsUrl: "https://support.atlassian.com/bitbucket-cloud/docs/create-an-app-password/",
    fields: [
      { key: "username", label: "Bitbucket username", required: true },
      { key: "workspace", label: "Workspace", required: true, placeholder: "acme" },
      { key: "repo", label: "Repository", required: true },
      { key: "appPassword", label: "App password", type: "password", required: true, secret: true, help: "Needs Repositories: Read." },
    ],
    verify: async (c, secret) => {
      const repo = await json(await safeFetch(`https://api.bitbucket.org/2.0/repositories/${encodeURIComponent(c.workspace)}/${encodeURIComponent(c.repo)}`, { headers: { authorization: basicAuth(c.username, secret) } }), "Bitbucket");
      return { account: repo.full_name };
    },
  },
  {
    key: "jira",
    name: "Jira",
    category: "Planning",
    description: "Link a Jira Cloud project to see its tickets alongside yours.",
    docsUrl: "https://id.atlassian.com/manage-profile/security/api-tokens",
    fields: [
      { key: "siteUrl", label: "Jira site", type: "url", required: true, placeholder: "https://acme.atlassian.net" },
      { key: "email", label: "Account email", required: true },
      { key: "projectKey", label: "Project key", required: true, placeholder: "PAY" },
      { key: "apiToken", label: "API token", type: "password", required: true, secret: true },
    ],
    verify: async (c, token) => {
      const base = clean(c.siteUrl);
      const headers = { authorization: basicAuth(c.email, token), accept: "application/json" };
      const me = await json(await safeFetch(`${base}/rest/api/3/myself`, { headers }), "Jira");
      await json(await safeFetch(`${base}/rest/api/3/project/${encodeURIComponent(c.projectKey)}`, { headers }), "Jira");
      return { account: me.displayName };
    },
  },
  {
    key: "linear",
    name: "Linear",
    category: "Planning",
    description: "Connect a Linear workspace.",
    docsUrl: "https://linear.app/settings/account/security",
    fields: [{ key: "apiKey", label: "Personal API key", type: "password", required: true, secret: true, placeholder: "lin_api_…" }],
    verify: async (_c, key) => {
      const res = await safeFetch("https://api.linear.app/graphql", { method: "POST", headers: { authorization: key, "content-type": "application/json" }, body: JSON.stringify({ query: "{ viewer { name } }" }) });
      const body = await json(res, "Linear");
      if (body.errors) throw new ApiError(400, "Linear rejected the API key");
      return { account: body.data?.viewer?.name };
    },
  },
  {
    key: "notion",
    name: "Notion",
    category: "Planning",
    description: "Connect a Notion integration for docs and wikis.",
    docsUrl: "https://www.notion.so/profile/integrations",
    fields: [{ key: "token", label: "Integration secret", type: "password", required: true, secret: true, placeholder: "ntn_…" }],
    verify: async (_c, token) => {
      const me = await json(await safeFetch("https://api.notion.com/v1/users/me", { headers: { authorization: `Bearer ${token}`, "notion-version": "2022-06-28" } }), "Notion");
      return { account: me.name || me.bot?.workspace_name };
    },
  },
  {
    key: "figma",
    name: "Figma",
    category: "Design",
    description: "Connect Figma so designers' files can be referenced from tickets.",
    docsUrl: "https://www.figma.com/developers/api#access-tokens",
    fields: [{ key: "token", label: "Personal access token", type: "password", required: true, secret: true }],
    verify: async (_c, token) => {
      const me = await json(await safeFetch("https://api.figma.com/v1/me", { headers: { "x-figma-token": token } }), "Figma");
      return { account: me.handle || me.email };
    },
  },
  {
    key: "slack",
    name: "Slack",
    category: "Communication",
    description: "Post ticket and project updates to a Slack channel.",
    docsUrl: "https://api.slack.com/messaging/webhooks",
    canNotify: true,
    fields: [
      { key: "channel", label: "Channel (label only)", placeholder: "#engineering" },
      { key: "webhookUrl", label: "Incoming webhook URL", type: "password", required: true, secret: true, placeholder: "https://hooks.slack.com/services/…", help: "Each team can use its own channel's webhook." },
    ],
    verify: async (c, url) => {
      if (!/^https:\/\/hooks\.slack\.com\//.test(url)) throw new ApiError(400, "That does not look like a Slack webhook URL (https://hooks.slack.com/…)");
      const res = await safeFetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "✅ Veloryn is now connected to this channel." }) });
      if (!res.ok) throw new ApiError(400, `Slack rejected the webhook (${res.status})`);
      return { account: c.channel || "Slack channel" };
    },
  },
  {
    key: "teams",
    name: "Microsoft Teams",
    category: "Communication",
    description: "Post ticket and project updates to a Teams channel through a Workflows webhook.",
    docsUrl: "https://learn.microsoft.com/en-us/microsoftteams/platform/webhooks-and-connectors/how-to/add-incoming-webhook",
    canNotify: true,
    fields: [
      { key: "channel", label: "Channel (label only)", placeholder: "Engineering" },
      { key: "webhookUrl", label: "Workflow webhook URL", type: "password", required: true, secret: true, placeholder: "https://…logic.azure.com/…" },
    ],
    verify: async (c, url) => {
      const res = await safeFetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(teamsCard("✅ Veloryn is now connected to this channel.")) });
      if (!res.ok) throw new ApiError(400, `Teams rejected the webhook (${res.status})`);
      return { account: c.channel || "Teams channel" };
    },
  },
  {
    key: "webhook",
    name: "Custom webhook",
    category: "Automation",
    description: "Send events as JSON to any URL (Zapier, Make, n8n, your own service).",
    canNotify: true,
    fields: [{ key: "url", label: "Endpoint URL", type: "password", required: true, secret: true, placeholder: "https://example.com/hooks/veloryn" }],
    verify: async (_c, url) => {
      const res = await safeFetch(url, { method: "POST", headers: { "content-type": "application/json", "x-veloryn-event": "ping" }, body: JSON.stringify({ event: "ping", text: "Veloryn webhook test", at: new Date().toISOString() }) });
      if (res.status >= 400) throw new ApiError(400, `The endpoint answered ${res.status}`);
      return { account: new URL(url).hostname };
    },
  },
  { key: "google-calendar", name: "Google Calendar", category: "Calendar", description: "Sync meetings both ways. Needs Google sign-in (OAuth).", comingSoon: true, fields: [] },
  { key: "outlook", name: "Outlook Calendar", category: "Calendar", description: "Sync meetings both ways. Needs Microsoft sign-in (OAuth).", comingSoon: true, fields: [] },
];

export const findProvider = (key: string) => PROVIDERS.find((p) => p.key === key);

export const teamsCard = (text: string) => ({
  type: "message",
  attachments: [{ contentType: "application/vnd.microsoft.card.adaptive", content: { type: "AdaptiveCard", version: "1.4", body: [{ type: "TextBlock", text, wrap: true }] } }],
});

// What the UI is allowed to see about a provider (no functions).
export const providerView = (p: Provider) => ({
  key: p.key,
  name: p.name,
  category: p.category,
  description: p.description,
  docsUrl: p.docsUrl,
  comingSoon: !!p.comingSoon,
  canSync: !!p.canSync,
  canNotify: !!p.canNotify,
  fields: p.fields.map((f) => ({ ...f, type: f.type ?? "text" })),
});
