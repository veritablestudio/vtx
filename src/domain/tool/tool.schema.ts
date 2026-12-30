import { z } from "zod";

// What the model fills in to call each tool. It reads the descriptions.
const path = z
  .string()
  .min(1)
  .describe("From the project folder, or a full path.");

const ToolReadInput = z.object({
  path,
  offset: z.int().min(1).optional().describe("The first line, from 1."),
  limit: z.int().min(1).optional().describe("How many lines."),
});
type ToolReadInput = z.infer<typeof ToolReadInput>;

const ToolWriteInput = z.object({ path, content: z.string() });
type ToolWriteInput = z.infer<typeof ToolWriteInput>;

const ToolEditInput = z.object({
  path,
  oldText: z.string().min(1).describe("The exact text to replace."),
  newText: z.string(),
  replaceAll: z.boolean().optional(),
});
type ToolEditInput = z.infer<typeof ToolEditInput>;

const ToolBashInput = z.object({
  command: z.string().min(1),
  timeoutSeconds: z
    .int()
    .min(1)
    .max(600)
    .optional()
    .describe("How long it may take: 120 unless you say."),
});
type ToolBashInput = z.infer<typeof ToolBashInput>;

// Every tool by its name, and what the model is told about it.
const TOOLS = {
  read: ToolReadInput.describe(
    "Read a text file, with line numbers, or look at an image. Long files come a page at a time.",
  ),
  write: ToolWriteInput.describe(
    "Write a whole text file, making its folders. It replaces what was there: read a file first, and use edit for small changes.",
  ),
  edit: ToolEditInput.describe(
    "Replace exact text in one file. oldText must appear exactly once, unless replaceAll is true. Leave out read's line numbers.",
  ),
  bash: ToolBashInput.describe(
    "Run a zsh command in the project folder: search, git, tests, anything else. Each one starts fresh, and anything still running when it ends is stopped.",
  ),
};

export { ToolBashInput, ToolEditInput, ToolReadInput, TOOLS, ToolWriteInput };
