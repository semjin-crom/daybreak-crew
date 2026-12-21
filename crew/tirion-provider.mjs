import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { messageToText } from '@future-agi/omega-core';

export function createTirionAskProvider({ repoDir = process.cwd() } = {}) {
  return {
    id: 'tirion-ask',
    supports: ['text'],
    async generate(request) {
      const prompt = request.messages.map(m => `${m.role}\n${messageToText(m)}`).join('\n\n');
      const dir = await mkdtemp(join(tmpdir(), 'tirion-ask-'));
      const resultFile = join(dir, 'result.json');
      try {
        const args = [
          '--mode', 'ask',
          '--access', 'workspace',
          '--prompt-permission-mode', 'fail-on-ask',
          '--shell-sandbox', 'required',
          '--no-subagents',
          '--no-memory-auto-save',
          '--max-model-requests', '5',
          '--timeout', '180',
          '--format', 'result-json',
          '--result-file', resultFile,
          '--prompt', '-',
        ];
        const { code, signal, stderr } = await new Promise((resolve, reject) => {
          const child = spawn(join(homedir(), '.local/bin/tirion'), args, {
            cwd: repoDir, stdio: ['pipe', 'ignore', 'pipe'],
          });
          let stderr = '';
          child.stderr.setEncoding('utf8').on('data', chunk => {
            stderr = (stderr + chunk).slice(0, 300);
          });
          child.once('error', reject);
          child.once('close', (code, signal) => resolve({ code, signal, stderr }));
          child.stdin.on('error', error => {
            if (error.code !== 'EPIPE') reject(error);
          });
          child.stdin.end(prompt);
        });
        if (code !== 0) throw new Error(`TIRION_ASK_EXIT_${code ?? signal}: ${stderr}`);
        const { final_text } = JSON.parse(await readFile(resultFile, 'utf8'));
        if (typeof final_text !== 'string' || !final_text.trim()) throw new Error('EMPTY_TIRION_RESPONSE');
        return { content: final_text, toolCalls: [] };
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  };
}
