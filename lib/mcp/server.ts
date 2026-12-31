import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { CHAT_MODEL_ID } from "../gemini/model-config.ts";
import {
  createCalendarEvent,
  listCalendarEvents,
} from "../google/calendar.ts";

/**
 * ANVIX as an MCP server (stateless, spec 2026-07-28, SDK v1.x).
 *
 * One server instance is created per request and connected to a fresh
 * `WebStandardStreamableHTTPServerTransport` with
 * `sessionIdGenerator: undefined` (stateless — no handshake, no session
 * store), which is what fits a Vercel serverless function.
 *
 * Auth is the route's job (`app/api/mcp/route.ts`): every caller is a
 * verified ANVIX user (Supabase Bearer token, or an ANVIX API key once
 * the public API lands). The tools below only ever act as that user.
 *
 * Tools:
 * - `anvix_chat` — ask ANVIX anything (one Gemini call, shared quota).
 * - `anvix_calendar_today` — today's events from the caller's connected
 *   Google Calendar (errors honestly when not connected).
 * - `anvix_calendar_create` — add an event to the caller's calendar.
 *
 * The chat tool is deliberately non-streaming: MCP tool calls return one
 * result, and the chat route's NDJSON stream has no meaning here.
 */

export interface McpContext {
  /** The verified ANVIX user id calling the server. */
  userId: string;
  /**
   * A function returning a fresh Google access token for this user, or
   * null when the user never connected Calendar. Injected so the tools
   * never touch Supabase directly.
   */
  getCalendarAccessToken: () => Promise<string | null>;
  /** Test seam: replaces the real Gemini call. */
  chatImpl?: (prompt: string) => Promise<string>;
}

/** Shared-quota guard (audit M11): one MCP chat call is one prompt. */
export const MCP_CHAT_PROMPT_MAX_CHARS = 20_000;

function isValidTimeZone(value: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

async function defaultChat(prompt: string): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("Chat is not configured on this deployment.");
  }
  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({ model: CHAT_MODEL_ID });
  const result = await model.generateContent(prompt);
  return result.response.text();
}

/** UTC instants bounding today in the given IANA timezone. */
function dayRangeInTimeZone(timeZone: string): {
  timeMinIso: string;
  timeMaxIso: string;
} {
  const now = new Date();
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value ?? "0");
  // Offset of the zone at UTC noon of that local date.
  const utcNoon = Date.UTC(get("year"), get("month") - 1, get("day"), 12);
  const zoneAsUtc = new Date(
    new Date(utcNoon).toLocaleString("en-US", { timeZone })
  ).getTime();
  const offsetMs = zoneAsUtc - utcNoon;
  const startUtc = Date.UTC(get("year"), get("month") - 1, get("day")) - offsetMs;
  return {
    timeMinIso: new Date(startUtc).toISOString(),
    timeMaxIso: new Date(startUtc + 24 * 60 * 60_000).toISOString(),
  };
}

function textResult(text: string) {
  return { content: [{ type: "text" as const, text }] };
}

function errorResult(text: string) {
  return { content: [{ type: "text" as const, text }], isError: true };
}

export function createAnvixMcpServer(context: McpContext): McpServer {
  const server = new McpServer({
    name: "anvix-ai",
    version: "0.1.0",
  });

  server.registerTool(
    "anvix_chat",
    {
      title: "Ask ANVIX",
      description:
        "Ask the ANVIX AI assistant a question. Returns a plain-text answer.",
      inputSchema: {
        prompt: z
          .string()
          .min(1)
          .max(MCP_CHAT_PROMPT_MAX_CHARS)
          .describe("The question or prompt."),
      },
    },
    async ({ prompt }) => {
      try {
        const answer = await (context.chatImpl ?? defaultChat)(prompt);
        return textResult(answer);
      } catch (error) {
        // Generic outward error (M11): upstream messages can carry
        // provider/config detail; log server-side only.
        console.error("[ANVIX MCP] anvix_chat failed:", error);
        return errorResult("ANVIX chat failed. Please try again.");
      }
    }
  );

  server.registerTool(
    "anvix_calendar_today",
    {
      title: "Today's calendar",
      description:
        "List the caller's Google Calendar events for today. Fails honestly when Calendar is not connected.",
      inputSchema: {
        timeZone: z
          .string()
          .max(64)
          .optional()
          .describe(
            "IANA timezone for 'today' (e.g. Asia/Kolkata). Defaults to Asia/Kolkata."
          ),
      },
    },
    async ({ timeZone }) => {
      const accessToken = await context.getCalendarAccessToken();
      if (!accessToken) {
        return errorResult(
          "Google Calendar is not connected for this user. Connect it from the ANVIX Calendar page first."
        );
      }
      const zone = timeZone ?? "Asia/Kolkata";
      if (!isValidTimeZone(zone)) {
        return errorResult(`Unknown timezone: ${zone}`);
      }
      const { timeMinIso, timeMaxIso } = dayRangeInTimeZone(zone);
      const result = await listCalendarEvents(accessToken, {
        timeMinIso,
        timeMaxIso,
      });
      if (!result.success) {
        console.error("[ANVIX MCP] calendar read failed:", result.error);
        return errorResult("Could not read the calendar. Please try again.");
      }
      if (result.data.length === 0) {
        return textResult("Nothing on your calendar today.");
      }
      const lines = result.data.map((event) => {
        const start = event.start.dateTime ?? event.start.date ?? "?";
        const end = event.end.dateTime ?? event.end.date ?? "?";
        return `- ${event.summary}: ${start} to ${end}${
          event.location ? ` at ${event.location}` : ""
        }`;
      });
      return textResult(`Today's events:\n${lines.join("\n")}`);
    }
  );

  server.registerTool(
    "anvix_calendar_create",
    {
      title: "Create calendar event",
      description: "Add an event to the caller's Google Calendar.",
      inputSchema: {
        summary: z.string().min(1).max(300).describe("Event title."),
        startIso: z
          .string()
          .max(64)
          .describe("Start, ISO 8601 date-time with timezone offset."),
        endIso: z
          .string()
          .max(64)
          .describe("End, ISO 8601 date-time with timezone offset."),
        description: z
          .string()
          .max(4000)
          .optional()
          .describe("Optional details."),
        location: z
          .string()
          .max(500)
          .optional()
          .describe("Optional location."),
        timeZone: z
          .string()
          .max(64)
          .optional()
          .describe(
            "IANA timezone for the event (e.g. Asia/Kolkata). Defaults to Asia/Kolkata."
          ),
      },
    },
    async ({ summary, startIso, endIso, description, location, timeZone }) => {
      const zone = timeZone ?? "Asia/Kolkata";
      if (!isValidTimeZone(zone)) {
        return errorResult(`Unknown timezone: ${zone}`);
      }
      if (
        Number.isNaN(Date.parse(startIso)) ||
        Number.isNaN(Date.parse(endIso)) ||
        Date.parse(endIso) <= Date.parse(startIso)
      ) {
        return errorResult(
          "Start and end must be valid ISO 8601 date-times, with end after start."
        );
      }
      const accessToken = await context.getCalendarAccessToken();
      if (!accessToken) {
        return errorResult(
          "Google Calendar is not connected for this user. Connect it from the ANVIX Calendar page first."
        );
      }
      const result = await createCalendarEvent(accessToken, {
        summary,
        startIso,
        endIso,
        description,
        location,
        timeZone: zone,
      });
      if (!result.success) {
        console.error("[ANVIX MCP] calendar create failed:", result.error);
        return errorResult("Could not create the event. Please try again.");
      }
      return textResult(
        `Created: ${result.data.summary} (${result.data.start.dateTime ?? result.data.start.date} to ${result.data.end.dateTime ?? result.data.end.date}).`
      );
    }
  );

  return server;
}
