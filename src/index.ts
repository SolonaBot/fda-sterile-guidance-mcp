import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
} from '@modelcontextprotocol/sdk/types.js';
import fetch from 'node-fetch';
import * as pdf from 'pdf-parse';
import * as fs from 'fs';
import * as path from 'path';

interface GuidanceDocument {
  id: string;
  title: string;
  url: string;
}

class FDASterileGuidanceServer {
  private server: Server;
  private readonly DOCUMENTS: GuidanceDocument[] = [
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
  private readonly CACHE_DIR = path.join(process.cwd(), 'cache');

  constructor() {
    console.error('Initializing FDASterileGuidanceServer...');
    this.server = new Server(
      {
        name: 'fda-sterile-guidance-mcp',
        version: '1.0.0',
      }
    );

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

  private setupToolHandlers() {
    this.server.setRequestHandler(ListToolsRequestSchema, async () => ({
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

    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const { name, arguments: args } = request.params;

      try {
        switch (name) {
          case 'list_fda_guidance_documents':
            return this.listGuidanceDocuments();
          case 'get_fda_guidance_text':
            return await this.getGuidanceText(args?.id as string, args?.section as string);
          default:
            throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${name}`);
        }
      } catch (error) {
        if (error instanceof McpError) throw error;
        throw new McpError(ErrorCode.InternalError, `Tool error: ${error}`);
      }
    });
  }

  private listGuidanceDocuments() {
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

  private async getGuidanceText(id: string, section?: string) {
    const doc = this.DOCUMENTS.find(d => d.id === id);
    if (!doc) {
      throw new McpError(ErrorCode.InvalidParams, `Document with id "${id}" not found`);
    }

    const cachePath = path.join(this.CACHE_DIR, `${id}.pdf`);

    let buffer: Buffer;

    if (fs.existsSync(cachePath)) {
      console.error(`Loading cached PDF for ${id}`);
      buffer = fs.readFileSync(cachePath);
    } else {
      console.error(`Fetching PDF for ${id} from ${doc.url}`);
      const response = await fetch(doc.url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36'
        }
      });

      if (!response.ok) {
        throw new McpError(ErrorCode.InternalError, `Failed to fetch PDF: HTTP ${response.status}`);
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

  private normalizeText(text: string): string {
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

  private stripDocumentMap(text: string): string {
    // For FDA documents, no specific document map to strip
    return text;
  }

  private extractSection(text: string, section: string): string {
    const sectionName = section;
    const sectionNameLower = sectionName.toLowerCase();
    let sectionNumber = section;

    // Map Arabic numerals to Roman for FDA guidance sections
    if (section === '1') sectionNumber = 'I';
    else if (section === '2') sectionNumber = 'II';
    else if (section === '3') sectionNumber = 'III';
    else if (section === '4') sectionNumber = 'IV';
    else if (section === '5') sectionNumber = 'V';
    else if (section === '6') sectionNumber = 'VI';
    else if (section === '7') sectionNumber = 'VII';
    else if (section === '8') sectionNumber = 'VIII';
    else if (section === '9') sectionNumber = 'IX';
    else if (section === '10') sectionNumber = 'X';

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

      const isSameOrChildSection =
        headingNumber === normalizedSection ||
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

  private cleanText(text: string): string {
    return text
      .replace(/\u00a0/g, ' ')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  async run() {
    console.error('FDA Sterile Guidance MCP server starting...');
    const transport = new StdioServerTransport();
    await this.server.connect(transport);
    console.error('FDA Sterile Guidance MCP server connected and ready');
  }
}

// Start the MCP server
const server = new FDASterileGuidanceServer();
server.run().catch(console.error);