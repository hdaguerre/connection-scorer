import { N8nUnavailable, postWebhook, sameOrigin } from "@/lib/n8n";
import { fallbackRubric } from "@/lib/rubric/fallback";
import { validateRubric } from "@/lib/rubric/validate";
import type { JevField, Positioning, Rubric } from "@/lib/types";

export const maxDuration = 120;

// Positioning + available fields → hidden rubric. n8n Workflow B first; the
// deterministic fallback when n8n isn't set up or returns something invalid.
export async function POST(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: "forbidden" }, { status: 403 });
  const { positioning, available } = (await req.json()) as { positioning: Positioning; available: JevField[] };
  if (!positioning?.target_titles?.length) {
    return Response.json({ error: "positioning needs at least one target title" }, { status: 400 });
  }
  if (!available?.includes("title")) {
    return Response.json({ error: "the contacts file needs a job title column" }, { status: 400 });
  }

  let note = "";
  try {
    const rubric = await postWebhook<Rubric>("rubric", { positioning, available_fields: available });
    const errors = validateRubric(rubric, available);
    if (!errors.length) return Response.json({ source: "n8n", rubric });
    note = `n8n rubric rejected: ${errors.slice(0, 3).join("; ")}`;
  } catch (e) {
    note = e instanceof N8nUnavailable ? e.message : `n8n failed: ${(e as Error).message}`;
  }

  const rubric = fallbackRubric(positioning, available);
  const errors = validateRubric(rubric, available);
  if (errors.length) return Response.json({ error: "fallback rubric invalid", details: errors }, { status: 500 });
  return Response.json({ source: "fallback", note, rubric });
}
