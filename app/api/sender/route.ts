import { N8nUnavailable, postWebhook, sameOrigin } from "@/lib/n8n";
import type { Positioning, SenderProfile } from "@/lib/types";

export const maxDuration = 300; // Apify runs can take a minute or two

interface SenderResponse {
  sender: SenderProfile;
  positioning: Positioning;
}

const LINKEDIN_PROFILE = /^https:\/\/([a-z]{2,3}\.)?linkedin\.com\/in\/[^/?#]+\/?/i;

function looksValid(r: SenderResponse): boolean {
  const p = r?.positioning;
  return (
    !!r?.sender?.name &&
    !!p &&
    ["who_they_are", "what_they_sell", "who_they_serve", "niche"].every((k) => typeof p[k as keyof Positioning] === "string") &&
    Array.isArray(p.target_titles) &&
    Array.isArray(p.target_industries) &&
    Array.isArray(p.anti_targets)
  );
}

// Sender LinkedIn URL → profile + company (Apify) → inferred positioning (Claude). All in n8n Workflow A.
export async function POST(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: "forbidden" }, { status: 403 });
  const { sender_url } = (await req.json()) as { sender_url: string };
  const url = sender_url?.trim();
  if (!url || !LINKEDIN_PROFILE.test(url)) {
    return Response.json({ error: "paste a LinkedIn profile URL like https://www.linkedin.com/in/someone" }, { status: 400 });
  }
  try {
    const r = await postWebhook<SenderResponse>("sender", { sender_url: url }, 280_000);
    if (!looksValid(r)) return Response.json({ error: "n8n returned an unexpected shape" }, { status: 502 });
    return Response.json(r);
  } catch (e) {
    if (e instanceof N8nUnavailable) {
      return Response.json({ error: `Sender lookup unavailable: ${e.message}. Use the demo sender or fill the positioning by hand.` }, { status: 503 });
    }
    return Response.json({ error: (e as Error).message }, { status: 502 });
  }
}
