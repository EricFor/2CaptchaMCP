#!/usr/bin/env node

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
    ListToolsRequestSchema,
    CallToolRequestSchema
} from "@modelcontextprotocol/sdk/types.js";
import { Solver } from '2captcha';
import fs from 'fs';
import path from 'path';

const API_KEY = process.env.TWOCAPTCHA_API_KEY;

if (!API_KEY) {
    console.error("Error: TWOCAPTCHA_API_KEY environment variable is required.");
    process.exit(1);
}

const solver = new Solver(API_KEY);

const server = new Server(
    {
        name: "2captcha-mcp",
        version: "1.0.21"
    },
    {
        capabilities: { tools: {} }
    }
);

/* =========================================================================
   TOOL DEFINITIONS
   ========================================================================= */

const TOOLS = [
    {
        name: "get_balance",
        description: "Check your 2Captcha account balance.",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        handler: async () => {
            const balance = await solver.balance();
            return `Balance: $${balance}`;
        }
    },
    {
        name: "report_incorrect",
        description: "Report a captcha result as incorrect (for refund) or correct.",
        inputSchema: {
            type: "object",
            properties: {
                taskId: { type: "string", description: "The task ID returned by a solve tool." },
                wasCorrect: { type: "boolean", default: false, description: "true = good report, false = bad report (default)." }
            },
            required: ["taskId"],
            additionalProperties: false
        },
        handler: async (args) => {
            if (args.wasCorrect) {
                await solver.goodReport(args.taskId);
            } else {
                await solver.report(args.taskId);
            }
            return "OK";
        }
    },

    /* ---- Captcha Tools ---- */
    {
        name: "solve_image",
        description: "Solve an image captcha. Supports: local file path, base64 string, data-URI, or an HTML snippet with an <img> tag.",
        inputSchema: {
            type: "object",
            properties: {
                body: { type: "string", description: "File path, base64 data, data-URI (data:image/...), or HTML snippet (<img src='...'>)." },
                numeric: { type: "integer", description: "0=default, 1=only digits, 2=only letters, 3=either, 4=must have both.", default: 0 },
                min_len: { type: "integer", description: "Minimum length.", default: 0 },
                max_len: { type: "integer", description: "Maximum length.", default: 0 },
                phrase: { type: "integer", description: "1 if answer has spaces.", default: 0 },
                regsense: { type: "integer", description: "1 if case-sensitive.", default: 0 },
                language: { type: "integer", description: "0=not specified, 1=cyrillic, 2=latin.", default: 0 },
                lang: { type: "string", description: "Language code, e.g. 'en'." }
            },
            required: ["body"],
            additionalProperties: false
        },
        handler: async (args) => {
            let input = (args.body || "").trim();
            let b64 = "";

            // 1. Local file path check
            if (fs.existsSync(input) && fs.statSync(input).isFile()) {
                b64 = fs.readFileSync(input, 'base64');
            }
            // 2. HTML extraction
            else if (input.includes("<img")) {
                const match = input.match(/src=["']?(data:image\/[^;]+;base64,[A-Za-z0-9+/=]+)["']?/i);
                if (match) {
                    b64 = match[1].split(",").pop();
                } else {
                    throw new Error("Could not extract base64 image from HTML snippet.");
                }
            }
            // 3. Data-URI / Base64
            else {
                b64 = input.includes(";base64,") ? input.split(",").pop() : input;
            }

            const extra = {};
            if (args.numeric) extra.numeric = args.numeric;
            if (args.min_len) extra.min_len = args.min_len;
            if (args.max_len) extra.max_len = args.max_len;
            if (args.phrase) extra.phrase = args.phrase;
            if (args.regsense) extra.regsense = args.regsense;
            if (args.language) extra.language = args.language;
            if (args.lang) extra.lang = args.lang;

            // positional: imageCaptcha(base64, extra_object)
            return await solver.imageCaptcha(b64, extra);
        }
    },


    {
        name: "solve_recaptcha_v2",
        description: "Solve reCAPTCHA v2 or Enterprise.",
        inputSchema: {
            type: "object",
            properties: {
                pageurl: { type: "string", description: "Full URL of the page." },
                googlekey: { type: "string", description: "Value of data-sitekey attribute." },
                enterprise: { type: "boolean", default: false, description: "Set to true for enterprise version." },
                invisible: { type: "boolean", default: false, description: "Set to true for invisible version." }
            },
            required: ["pageurl", "googlekey"],
            additionalProperties: false
        },
        handler: async (args) => {
            const extra = {};
            if (args.enterprise) extra.enterprise = 1;
            if (args.invisible) extra.invisible = 1;
            // positional: recaptcha(googlekey, pageurl, extra)
            return await solver.recaptcha(args.googlekey, args.pageurl, extra);
        }
    },

    {
        name: "solve_hcaptcha",
        description: "Solve hCaptcha.",
        inputSchema: {
            type: "object",
            properties: {
                pageurl: { type: "string", description: "Full URL of the page." },
                sitekey: { type: "string", description: "Value of data-sitekey attribute." }
            },
            required: ["pageurl", "sitekey"],
            additionalProperties: false
        },
        handler: async (args) => {
            // positional: hcaptcha(sitekey, pageurl, extra)
            return await solver.hcaptcha(args.sitekey, args.pageurl);
        }
    },


    {
        name: "solve_turnstile",
        description: "Solve Cloudflare Turnstile.",
        inputSchema: {
            type: "object",
            properties: {
                pageurl: { type: "string", description: "Full URL of the page." },
                sitekey: { type: "string", description: "Value of data-sitekey attribute." }
            },
            required: ["pageurl", "sitekey"],
            additionalProperties: false
        },
        handler: async (args) => {
            // positional: turnstile(sitekey, pageurl, extra)
            return await solver.turnstile(args.sitekey, args.pageurl);
        }
    },


    {
        name: "solve_arkose",
        description: "Solve FunCaptcha/Arkose.",
        inputSchema: {
            type: "object",
            properties: {
                pageurl: { type: "string", description: "Full URL of the page." },
                publickey: { type: "string", description: "Public key (data-pkey)." },
                surl: { type: "string", description: "Service URL (optional)." }
            },
            required: ["pageurl", "publickey"],
            additionalProperties: false
        },
        handler: async (args) => {
            // positional: funCaptcha(publicKey, pageURL, serviceURL, extra)
            return await solver.funCaptcha(args.publickey, args.pageurl, args.surl);
        }
    },


    {
        name: "solve_geetest",
        description: "Solve GeeTest v3.",
        inputSchema: {
            type: "object",
            properties: {
                pageurl: { type: "string", description: "Full URL of the page." },
                gt: { type: "string", description: "gt value." },
                challenge: { type: "string", description: "challenge value." }
            },
            required: ["pageurl", "gt", "challenge"],
            additionalProperties: false
        },
        handler: async (args) => {
            // positional: geetest(gt, challenge, pageurl, extra)
            return await solver.geetest(args.gt, args.challenge, args.pageurl);
        }
    },
];

/* ----------------------- LIST TOOLS ----------------------- */

server.setRequestHandler(ListToolsRequestSchema, async () => {
    return {
        tools: TOOLS.map(t => ({
            name: t.name,
            description: t.description,
            inputSchema: t.inputSchema
        }))
    };
});

/* ----------------------- CALL TOOL ----------------------- */

const TOOL_MAP = Object.fromEntries(TOOLS.map(t => [t.name, t]));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;

    const tool = TOOL_MAP[name];
    if (!tool) {
        throw new Error(`Unknown tool: ${name}`);
    }

    try {
        const result = await tool.handler(args || {});


        if (typeof result === "string") {
            return { content: [{ type: "text", text: result }] };
        }

        // SDK returns { data: 'answer', id: 'taskId' }
        const solved = result.data ?? result;
        const taskId = result.id ?? "N/A";

        return {
            content: [{
                type: "text",
                text: `solved: ${solved}\ntaskId: ${taskId}`
            }]
        };
    } catch (err) {
        return {
            content: [{ type: "text", text: `Error: ${err.message}` }],
            isError: true
        };
    }
});



async function main() {
    const transport = new StdioServerTransport();
    await server.connect(transport);
    console.error("2Captcha MCP running (SDK mode)");
}

main().catch((err) => {
    console.error("Fatal error:", err);
    process.exit(1);
});