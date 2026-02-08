"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const index_js_1 = require("@modelcontextprotocol/sdk/server/index.js");
const stdio_js_1 = require("@modelcontextprotocol/sdk/server/stdio.js");
const types_js_1 = require("@modelcontextprotocol/sdk/types.js");
const node_fetch_1 = __importDefault(require("node-fetch"));
const pdf = __importStar(require("pdf-parse"));
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
class FDASterileGuidanceServer {
    constructor() {
        this.DOCUMENTS = [
            {
                id: 'aseptic-processing-cgmp',
                title: 'Sterile Drug Products Produced by Aseptic Processing — Current Good Manufacturing Practice (2004)',
                url: 'https://www.fda.gov/media/71026/download'
            },
            {
                id: 'container-closure-integrity',
                title: 'Container and Closure System Integrity Testing in Lieu of Sterility Testing as a Component of the Stability Protocol for Sterile Products (2008)',
                url: 'https://www.fda.gov/media/71654/download'
            },
            {
                id: 'aseptic-validation',
                title: 'Validation of Aseptic Processing and Sterilization Processes (1987)',
                url: 'https://www.fda.gov/media/73953/download'
            },
            {
                id: 'terminal-sterilization',
                title: 'Sterile Drug Products Produced by Terminal Sterilization (1993)',
                url: 'https://www.fda.gov/media/73954/download'
            }
        ];
        this.CACHE_DIR = path.join(process.cwd(), 'cache');
        console.error('Initializing FDASterileGuidanceServer...');
        this.server = new index_js_1.Server({
            name: 'fda-sterile-guidance-mcp',
            version: '1.0.0',
        });
        // Ensure cache directory exists
        if (!fs.existsSync(this.CACHE_DIR)) {
            fs.mkdirSync(this.CACHE_DIR, { recursive: true });
        }
        console.error('Setting up tool handlers...');
        this.setupToolHandlers();
        this.server.onerror = (error) => console.error('[MCP Error]', error);
        process.on('SIGINT', async () => {
            await this.server.close();
            process.exit(0);
        });
        console.error('FDASterileGuidanceServer initialized successfully');
    }
    setupToolHandlers() {
        this.server.setRequestHandler(types_js_1.ListToolsRequestSchema, async () => ({
            tools: [
                {
                    name: 'list_fda_guidance_documents',
                    description: 'List all available FDA guidance documents for sterile products',
                    inputSchema: {
                        type: 'object',
                        properties: {}
                    }
                },
                {
                    name: 'get_fda_guidance_text',
                    description: 'Get full text content from a specific FDA guidance document',
                    inputSchema: {
                        type: 'object',
                        properties: {
                            id: {
                                type: 'string',
                                description: 'Document ID (e.g., "sterile-drug-substance", "aseptic-processing", "terminal-sterilization", "aseptic-processing-cgmp")'
                            },
                            section: {
                                type: 'string',
                                description: 'Optional: specific section number (e.g., "4") to extract'
                            }
                        },
                        required: ['id']
                    }
                }
            ],
        }));
        this.server.setRequestHandler(types_js_1.CallToolRequestSchema, async (request) => {
            const { name, arguments: args } = request.params;
            try {
                switch (name) {
                    case 'list_fda_guidance_documents':
                        return this.listGuidanceDocuments();
                    case 'get_fda_guidance_text':
                        return await this.getGuidanceText(args?.id, args?.section);
                    default:
                        throw new types_js_1.McpError(types_js_1.ErrorCode.MethodNotFound, `Unknown tool: ${name}`);
                }
            }
            catch (error) {
                if (error instanceof types_js_1.McpError)
                    throw error;
                throw new types_js_1.McpError(types_js_1.ErrorCode.InternalError, `Tool error: ${error}`);
            }
        });
    }
    listGuidanceDocuments() {
        return {
            content: [{
                    type: 'text',
                    text: JSON.stringify({
                        documents: this.DOCUMENTS.map(doc => ({
                            id: doc.id,
                            title: doc.title,
                            url: doc.url
                        })),
                        count: this.DOCUMENTS.length,
                        source: 'FDA Guidance Documents for Sterile Drug Products'
                    }, null, 2)
                }]
        };
    }
    async getGuidanceText(id, section) {
        const doc = this.DOCUMENTS.find(d => d.id === id);
        if (!doc) {
            throw new types_js_1.McpError(types_js_1.ErrorCode.InvalidParams, `Document with id "${id}" not found`);
        }
        const cachePath = path.join(this.CACHE_DIR, `${id}.pdf`);
        let buffer;
        if (fs.existsSync(cachePath)) {
            console.error(`Loading cached PDF for ${id}`);
            buffer = fs.readFileSync(cachePath);
        }
        else {
            console.error(`Fetching PDF for ${id} from ${doc.url}`);
            const response = await (0, node_fetch_1.default)(doc.url, {
                headers: {
                    'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36'
                }
            });
            if (!response.ok) {
                throw new types_js_1.McpError(types_js_1.ErrorCode.InternalError, `Failed to fetch PDF: HTTP ${response.status}`);
            }
            buffer = Buffer.from(await response.arrayBuffer());
            fs.writeFileSync(cachePath, buffer);
            console.error(`Cached PDF for ${id}`);
        }
        console.error(`Parsing PDF for ${id}`);
        const data = await pdf.default(buffer);
        const normalizedText = this.normalizeText(data.text);
        // If specific section requested, try to extract it
        const sectionText = section
            ? this.extractSection(normalizedText, section)
            : normalizedText;
        // Clean the text
        const extractedText = this.cleanText(sectionText);
        return {
            content: [{
                    type: 'text',
                    text: JSON.stringify({
                        id: doc.id,
                        title: doc.title,
                        url: doc.url,
                        section: section || 'Full document',
                        text: extractedText,
                        pages: data.numpages,
                        textLength: extractedText.length,
                        extractedAt: new Date().toISOString(),
                        source: 'FDA Guidance Documents for Sterile Drug Products'
                    }, null, 2)
                }]
        };
    }
    normalizeText(text) {
        const withoutDocMap = this.stripDocumentMap(text);
        const cleaned = withoutDocMap
            .replace(/\u00a0/g, ' ')
            .replace(/[ \t]+/g, ' ')
            .replace(/ *\n */g, '\n')
            .replace(/\n{3,}/g, '\n\n')
            .trim();
        const lines = cleaned
            .split('\n')
            .map(line => line.trim())
            .map(line => line.replace(/^(\d+)\s+(?=\d+\b)/, '').trim())
            .filter(line => line);
        return lines.join('\n');
    }
    stripDocumentMap(text) {
        // For FDA documents, no specific document map to strip
        return text;
    }
    extractSection(text, section) {
        const sectionName = section;
        const sectionNameLower = sectionName.toLowerCase();
        let sectionNumber = section;
        // Map Arabic numerals to Roman for FDA guidance sections
        if (section === '1')
            sectionNumber = 'I';
        else if (section === '2')
            sectionNumber = 'II';
        else if (section === '3')
            sectionNumber = 'III';
        else if (section === '4')
            sectionNumber = 'IV';
        else if (section === '5')
            sectionNumber = 'V';
        else if (section === '6')
            sectionNumber = 'VI';
        else if (section === '7')
            sectionNumber = 'VII';
        else if (section === '8')
            sectionNumber = 'VIII';
        else if (section === '9')
            sectionNumber = 'IX';
        else if (section === '10')
            sectionNumber = 'X';
        const lines = text.split('\n').map(line => line.trim()).filter(line => line);
        const headingRegex = /^([IVXLCDM\d]+(?:\.\d+)*)\s+(.*)$/;
        let startIndex = -1;
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            const headingMatch = line.match(headingRegex);
            if (!headingMatch) {
                continue;
            }
            const [, headingNumber, headingTitle] = headingMatch;
            const headingTitleTrimmed = headingTitle.trim();
            if (!/^[A-Z]/.test(headingTitleTrimmed)) {
                continue;
            }
            const headingTitleLower = headingTitleTrimmed.toLowerCase();
            if (headingNumber === sectionNumber || headingNumber === section) {
                startIndex = i;
                break;
            }
            if (headingTitleLower.startsWith(sectionNameLower)) {
                startIndex = i;
                break;
            }
        }
        if (startIndex === -1) {
            for (let i = 0; i < lines.length; i++) {
                if (/^[IVXLCDM\d]/.test(lines[i]) && lines[i].toLowerCase().includes(sectionNameLower)) {
                    startIndex = i;
                    break;
                }
            }
        }
        if (startIndex === -1) {
            return `Section ${section} not found in the document.`;
        }
        let endIndex = lines.length;
        const normalizedSection = sectionNumber || section;
        for (let i = startIndex + 1; i < lines.length; i++) {
            const line = lines[i];
            const headingMatch = line.match(headingRegex);
            if (!headingMatch) {
                continue;
            }
            const [, headingNumber, headingTitle] = headingMatch;
            if (!/^[A-Z]/.test(headingTitle.trim())) {
                continue;
            }
            const isSameOrChildSection = headingNumber === normalizedSection ||
                headingNumber.startsWith(`${normalizedSection}.`);
            if (!isSameOrChildSection) {
                endIndex = i;
                break;
            }
        }
        const sectionLines = lines.slice(startIndex, endIndex);
        const extractedText = sectionLines.join('\n');
        if (extractedText.trim().length < 200) {
            return `Section ${section} content appears incomplete. Extracted (${extractedText.length} chars): ${extractedText.substring(0, 500)}...`;
        }
        return extractedText;
    }
    cleanText(text) {
        return text
            .replace(/\u00a0/g, ' ')
            .replace(/[ \t]+/g, ' ')
            .replace(/\n{3,}/g, '\n\n')
            .trim();
    }
    async run() {
        console.error('FDA Sterile Guidance MCP server starting...');
        const transport = new stdio_js_1.StdioServerTransport();
        await this.server.connect(transport);
        console.error('FDA Sterile Guidance MCP server connected and ready');
    }
}
// Start the MCP server
const server = new FDASterileGuidanceServer();
server.run().catch(console.error);
