export const DIRECTIONS = [
  'Bold and high-contrast',
  'Warm and editorial',
  'Playful and compact',
  'Minimal and premium',
] as const;

export type PromptInput = {
  name: string;
  source: string;
  complaint: string;
  allowedImports: readonly string[];
  signature: string;
  direction: string;
};

export function buildPrompt(input: PromptInput): string {
  const hookRule = input.signature
    ? `Keep exactly the same hooks, in the same order and with the same arguments. The hook signature must match: ${input.signature}`
    : 'The original has no hooks, so do not use any hooks.';
  return [
    'Redesign one React Native component. Return only the complete TSX source, with no explanation and no markdown fences.',
    '',
    `Component: ${input.name}`,
    `Design direction: ${input.direction}`,
    `What the user wants fixed: "${input.complaint}"`,
    '',
    'Rules:',
    `- Export the component as \`export function ${input.name}(...)\` with the same props it accepts now.`,
    '- Copy the original props type declaration exactly, including any optional ref props, so the file still typechecks under TypeScript strict mode.',
    `- ${hookRule}`,
    `- Only import from these modules: ${input.allowedImports.join(', ')}. Do not import anything else.`,
    '- Stay self-contained in this file: only React Native primitives and the allowed imports above.',
    '- Keep the code compact, around 50-70 lines, and return only the TSX code.',
    '',
    'Original source:',
    input.source,
  ].join('\n');
}
