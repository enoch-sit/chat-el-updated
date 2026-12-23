// Feature: teacher-app-hub-logs-share, Property 31: MCP share calls stay backward compatible
import assert from "node:assert/strict";
import fc from "fast-check";
import { buildShareHtmlAppBody, NO_SHARE_FIELD_ERROR } from "@/lib/mcp/share-html-app-body";
import { ToolError } from "@/lib/mcp/protocol";
import { htmlAppsTools } from "@/lib/mcp/tools/html-apps";
import { propAsync } from "../speech/harness";

/** The body the previous share_html_app built (before share controls). */
function previousBody(args: Record<string, unknown>): Record<string, unknown> {
  const input: Record<string, unknown> = { sharedWithStudents: args.sharedWithStudents };
  if (args.classIds !== undefined && args.classIds !== null) input.classIds = args.classIds;
  if (args.sharedWithColleagues !== undefined && args.sharedWithColleagues !== null) input.sharedWithColleagues = args.sharedWithColleagues;
  return input;
}

const share = htmlAppsTools({}).find((t) => t.definition.name === "share_html_app")!;

async function run(args: Record<string, unknown>) {
  const sent: Record<string, unknown>[] = [];
  const ctx = {
    htmlApps: {
      share: async (_id: string, body: Record<string, unknown>) => {
        sent.push(body);
        return { ok: true };
      },
    },
  } as unknown as Parameters<typeof share.call>[1];
  try {
    await share.call(args, ctx);
    return { sent, error: null as unknown };
  } catch (error) {
    return { sent, error };
  }
}

propAsync(
  "old-style calls send the old body; no share field is a tool error; new fields alone omit sharedWithStudents",
  fc.oneof(
    fc.record(
      { sharedWithStudents: fc.boolean(), classIds: fc.array(fc.string({ maxLength: 6 }), { maxLength: 3 }), sharedWithColleagues: fc.boolean() },
      { requiredKeys: ["sharedWithStudents"] },
    ).map((a) => ({ kind: "old" as const, args: a as Record<string, unknown> })),
    fc.constant({ kind: "none" as const, args: {} as Record<string, unknown> }),
    fc.record(
      {
        paused: fc.boolean(),
        startsAt: fc.option(fc.constant("2027-01-15T08:00:00Z"), { nil: null }),
        endsAt: fc.option(fc.constant("2027-02-15T08:00:00Z"), { nil: null }),
        speechEnabled: fc.boolean(),
        customLoggingEnabled: fc.boolean(),
      },
      { requiredKeys: ["paused"] },
    ).map((a) => ({ kind: "new" as const, args: a as Record<string, unknown> })),
  ),
  async ({ kind, args }) => {
    const r = await run({ id: "a".repeat(24), ...args });
    if (kind === "old") {
      assert.equal(r.error, null);
      assert.deepEqual(r.sent[0], previousBody(args));
      assert.deepEqual(buildShareHtmlAppBody(args), previousBody(args));
    } else if (kind === "none") {
      assert.ok(r.error instanceof ToolError);
      assert.equal((r.error as Error).message, NO_SHARE_FIELD_ERROR);
      assert.equal(r.sent.length, 0, "no backend call");
    } else {
      assert.equal(r.error, null);
      assert.ok(!("sharedWithStudents" in r.sent[0]!));
      for (const [k, v] of Object.entries(args)) assert.deepEqual(r.sent[0]![k], v);
    }
  },
);
