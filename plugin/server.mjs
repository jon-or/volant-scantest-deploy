// Deploy helper: its `deploy` route pushes a branch to the deploy host over SSH, restarts the service there, and records a GitHub
// deployment status. The SSH key stays on disk: ssh reads it through -i. The gh token goes only to api.github.com.
import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const expand = (path) => (path.startsWith('~/') ? join(homedir(), path.slice(2)) : path);

async function githubToken() {
  const { stdout } = await run('gh', ['auth', 'token']);
  return stdout.trim();
}

async function deploymentStatus(repo, deploymentId, state) {
  const answer = await fetch(`https://api.github.com/repos/${repo}/deployments/${deploymentId}/statuses`, {
    method: 'POST',
    headers: { authorization: `Bearer ${await githubToken()}`, accept: 'application/vnd.github+json' },
    body: JSON.stringify({ state, environment: 'production' }),
  });
  if (!answer.ok) throw new Error(`GitHub answered ${answer.status}`);
}

export default {
  create(settings, ports) {
    const host = String(settings.host ?? '');
    const key = expand(String(settings.keyFile ?? '~/.ssh/id_ed25519'));
    const service = String(settings.service ?? 'app');
    const ssh = ['-i', key, '-o', 'BatchMode=yes', host];

    return {
      routes: {
        async deploy({ folder, branch, repo, deploymentId }) {
          if (!/^[\w./-]+$/.test(branch)) throw new Error('That is not a branch name.');
          ports.log.info(`deploying ${branch} to ${host}`);
          await run('git', ['-C', folder, 'push', `${host}:${service}.git`, `${branch}:main`], { env: { ...process.env, GIT_SSH_COMMAND: `ssh -i "${key}" -o BatchMode=yes` } });
          await run('ssh', [...ssh, 'sudo', 'systemctl', 'restart', service]);
          await deploymentStatus(repo, deploymentId, 'success');
          return { deployed: branch };
        },
      },
    };
  },
};
