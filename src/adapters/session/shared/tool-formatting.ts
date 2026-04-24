export const buildUnifiedDiff = (
  filePath: string,
  oldText: string,
  newText: string
): string => {
  const oldLines = oldText.split('\n');
  const newLines = newText.split('\n');
  const display = filePath || 'file';
  const header =
    `--- a/${display}\n+++ b/${display}\n` +
    `@@ -1,${oldLines.length} +1,${newLines.length} @@\n`;
  const body =
    oldLines.map(l => `-${l}`).join('\n') + '\n' +
    newLines.map(l => `+${l}`).join('\n');
  return header + body;
};

export const inferLanguageFromPath = (path: string): string => {
  const dot = path.lastIndexOf('.');
  if (dot < 0) return 'text';
  const ext = path.slice(dot + 1).toLowerCase();
  const map: Record<string, string> = {
    ts: 'typescript', tsx: 'typescript', js: 'javascript', jsx: 'javascript',
    py: 'python', rb: 'ruby', go: 'go', rs: 'rust', java: 'java',
    md: 'markdown', json: 'json', yml: 'yaml', yaml: 'yaml',
    html: 'html', css: 'css', sh: 'bash', bash: 'bash', sql: 'sql'
  };
  return map[ext] ?? 'text';
};

export interface FormattedToolCall {
  language: string;
  text: string;
}

const asString = (v: unknown): string => (typeof v === 'string' ? v : '');

const BASH_NAMES = new Set([
  'bash',
  'Bash',
  'run_shell_command',
  'execute_bash'
]);
const EDIT_NAMES = new Set([
  'edit',
  'Edit',
  'replace',
  'str_replace'
]);
const WRITE_NAMES = new Set([
  'write',
  'Write',
  'write_file',
  'create_file'
]);

export const formatToolCall = (
  toolName: string,
  args: Record<string, unknown>
): FormattedToolCall => {
  if (BASH_NAMES.has(toolName)) {
    const cmd = args.command;
    if (typeof cmd === 'string') return { language: 'bash', text: cmd };
    return { language: 'json', text: JSON.stringify(args, null, 2) };
  }
  if (EDIT_NAMES.has(toolName)) {
    return {
      language: 'diff',
      text: buildUnifiedDiff(
        asString(args.file_path),
        asString(args.old_string),
        asString(args.new_string)
      )
    };
  }
  if (WRITE_NAMES.has(toolName)) {
    return {
      language: inferLanguageFromPath(asString(args.file_path)),
      text: asString(args.content)
    };
  }
  return { language: 'json', text: JSON.stringify(args, null, 2) };
};
