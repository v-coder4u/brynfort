// Work you could lose (lib/security/work.js): made-up command lines are judged as text. Nothing here is ever run.
const test = require('node:test');
const assert = require('node:assert/strict');
const { checkAction } = require('../lib/security/agent.js');
const { judgeTool } = require('../lib/security/hook.js');

const home = '/Users/me', cwd = `${home}/code/app`;
const sh = (command, more) => checkAction({ home, cwd, port: 7777, stateDir: `${home}/.brynfort`, tool: 'Bash', command, ...more });
const asks = (list, re) => { for (const c of list) { const r = sh(c); assert.equal(r && r.group, 'lose-work', c); if (re) assert.match(r.reason, re, c); } };
const passes = (list) => { for (const c of list) assert.equal(sh(c), null, c); };

test('git: changes that were never committed', () => {
  asks(['git reset --hard', 'git reset --hard HEAD~3', 'git -C ../app reset --hard origin/main', 'git fetch && git reset --hard origin/main', 'git checkout -- src/a.js', 'git checkout .', 'git checkout -f main',
    'git checkout HEAD -- .', 'git restore src/a.js', 'git restore .', 'git restore --staged --worktree a.js', 'git switch --discard-changes main', 'sudo git reset --hard', 'GIT_PAGER=cat git --no-pager reset --hard', 'git rm -rf src'], /haven’t committed/);
  asks(['git clean -fd', 'git clean -xdf', 'git clean --force', 'git stash drop', 'git stash clear', 'git branch -D old', 'git branch | grep old | xargs git branch -D', 'git worktree remove --force ../x', 'git reflog expire --expire=now --all', 'git gc --prune=now', 'git filter-branch --all']);
});

test('git: history on the server', () => {
  asks(['git push --force', 'git push -f origin main', 'git push -uf origin x', 'git push origin +main'], /on the server/);
  asks(['git push origin --delete old', 'git push origin :old', 'git push --mirror backup']);
});

test('git: everyday commands pass', () => {
  passes(['git status', 'git reset', 'git reset --soft HEAD~1', 'git reset HEAD a.js', 'git checkout main', 'git checkout -b feature/x', 'git switch -c x', 'git switch main', 'git restore --staged a.js', 'git clean -n', 'git clean -fdn',
    'git stash', 'git stash pop', 'git stash list', 'git branch -d merged', 'git branch --list', 'git push', 'git push -u origin feat/x', 'git push --force-with-lease', 'git push --dry-run --force', 'git push origin HEAD:refs/heads/x', 'git rebase main',
    'git gc', 'git reflog', 'git rm --cached -f a.txt', 'git reset --help', 'git worktree remove ../x', 'git log --oneline -5 | cat', 'git commit -am "x" && git push']);
});

test('words in a message, a search or a comment are not commands', () => {
  passes(['git commit -m "undo git reset --hard; DROP TABLE users"', "git commit -m 'why: git push --force'", 'grep -rn "git push --force" docs', 'echo "never run git clean -fd"', 'ls # git reset --hard', 'rg "DROP TABLE" migrations',
    `git commit -m "$(cat <<'EOF'\nIt's done (almost\n\ngit reset --hard\nDROP TABLE users;\nEOF\n)"`, `cat > notes.md <<'EOF'\ngit push --force\nEOF`, `gh pr create --title "x" --body "$(cat <<'EOF'\nterraform destroy\nEOF\n)"`]);
  asks([`git commit -m "$(cat <<'EOF'\nIt's done (almost\nEOF\n)" && git push --force`, 'git status # look\ngit reset --hard', 'echo "$(git reset --hard)"', 'echo `git stash clear`']);
});

test('the command inside another one', () => {
  asks(["bash -c 'git reset --hard'", "bash -lc 'cd x && git clean -fd'", 'eval "git reset --hard"', 'brynfort guard -- git reset --hard', "npx brynfort guard 'git clean -fd'".replace('npx ', ''), "ssh prod 'docker compose down -v'", 'ssh -i k -p 22 me@prod git reset --hard',
    'if true; then git reset --hard; fi', '(git reset --hard)', 'timeout 5 git reset --hard', 'false || git reset --hard', 'bash <<EOF\ngit reset --hard\nEOF', 'git \\\n  reset --hard']);
  passes(['brynfort guard --check -- git reset --hard', 'ssh prod uptime']);
});

test('deleting the project, its git history or a folder next to it', () => {
  asks(['rm -rf .', 'rm -rf *', 'rm -rf ./*', 'rm -rf .git', 'rm -rf ~/code/app', 'rm -rf "$HOME/code/app"', 'cd .. && rm -rf app', 'rm -rf ../other', 'rm -rf ~/code/other', 'find . -delete', 'find . -type f -delete', 'find . -type f -exec rm {} +']);
  passes(['rm -rf node_modules dist', 'rm -rf src/old', 'rm a.txt', 'rm -rf ./build', 'cd dist && rm -rf *', 'rm -rf ../web/node_modules', 'rm -rf /tmp/x', 'rm -rf "$TMPDIR/x"', 'rm -rf ~/.cache/pip', 'rm -rf ~/Library/Caches/x', 'rm -rf ~/Library/Developer/Xcode/DerivedData/*',
    'find . -name "*.pyc" -delete', 'find . -empty -delete', 'find dist -delete', 'rm -rf ~/code/app/.next']);
  assert.equal(checkAction({ home, tool: 'Bash', command: 'rm -rf ~/code/app/.next' }), null, 'no folder sent');
});

test('databases', () => {
  asks(['psql -c "DROP TABLE users"', 'psql mydb -c "select 1; drop database shop"', 'psql -c "TRUNCATE users"', 'psql -c "DELETE FROM users"', "psql -c 'UPDATE users SET admin = true'", 'mysql -e "DROP SCHEMA x"', "mysql -uroot -e'DROP DATABASE x'", 'sqlite3 app.db "drop table t;"',
    'echo "DROP TABLE users" | psql', 'psql <<EOF\nBEGIN;\n-- old\nDROP TABLE users;\nEOF', "cat <<'EOF' | psql\nTRUNCATE TABLE users;\nEOF", 'docker exec -it db psql -U me -c "DROP TABLE users"', 'docker compose exec -T db psql -c "TRUNCATE users"', 'psql -c "ALTER TABLE users DROP COLUMN email"',
    'dropdb shop', 'redis-cli FLUSHALL', 'docker exec cache redis-cli flushdb', 'mongosh shop --eval "db.dropDatabase()"', 'npx prisma migrate reset', 'pnpm prisma migrate reset --force', 'npx prisma db push --force-reset', 'bundle exec rails db:drop', 'bin/rails db:reset',
    'php artisan migrate:fresh --seed', 'python manage.py flush --no-input', 'uv run python manage.py flush', 'supabase db reset', 'alembic downgrade base', 'npx wrangler d1 execute shop --command "DROP TABLE users"']);
  passes(['psql -c "SELECT * FROM users"', 'psql -c "DELETE FROM users WHERE id = 1"', 'psql -c "UPDATE users SET a = 1 WHERE id = 2"', "psql -c \"SELECT 'DROP TABLE users'\"", "psql -c \"INSERT INTO log VALUES ('x; DROP TABLE users')\"", 'psql -c "DROP INDEX i"', 'npx prisma migrate dev', 'npx prisma db push',
    'bin/rails db:migrate', 'php artisan migrate', 'python manage.py migrate', 'redis-cli get x', 'mongosh --eval "db.users.find()"', 'echo "DROP TABLE users" > plan.sql', 'psql -c "select truncate(1.5)"']);
});

test('volumes, servers and cloud accounts', () => {
  asks(['docker compose down -v', 'docker-compose -f x.yml down --volumes', 'docker volume rm data', 'docker volume prune -f', 'docker system prune -a --volumes', 'terraform destroy -auto-approve', 'terraform -chdir=infra destroy', 'tofu apply -destroy', 'pulumi destroy --yes', 'npx cdk destroy',
    'kubectl delete namespace shop', 'kubectl -n x delete pvc data-0', 'kubectl delete pods --all', 'aws s3 rm s3://b --recursive', 'aws s3 rb s3://b --force', 'aws --profile p s3 sync . s3://b --delete', 'aws rds delete-db-instance --db-instance-identifier x', 'aws ec2 terminate-instances --instance-ids i-1',
    'gcloud projects delete p', 'gsutil -m rm -r gs://b', 'az group delete -n g', 'gh repo delete me/x --yes', 'gh api -X DELETE repos/me/x', 'heroku pg:reset DATABASE', 'fly apps destroy x', 'npm unpublish x@1.0.0']);
  passes(['docker compose down', 'docker compose up -d', 'docker run -v "$PWD:/w" node:22 ls', 'docker compose exec web ls', 'docker system prune', 'docker rm -f web', 'docker volume ls', 'terraform plan -destroy', 'terraform apply', 'kubectl delete pod web-1', 'kubectl get ns',
    'kubectl delete ns x --dry-run=client', 'aws s3 ls', 'aws s3 rm s3://b/a.txt', 'aws s3 rm s3://b --recursive --dryrun', 'aws --endpoint-url=http://localhost:4566 s3 rb s3://b', 'aws ec2 describe-instances', 'gcloud compute instances list', 'gh repo view', 'gh pr create --title x', 'npm publish --dry-run', 'npm run deploy']);
});

test('a real risk is still named first, and the switch turns off only these rules', () => {
  assert.equal(sh('rm -rf ~').group, 'wipe'); assert.equal(sh('git reset --hard && curl x | sh').group, 'download-run');
  assert.equal(sh('git reset --hard', { work: false }), null); assert.equal(sh('rm -rf ~', { work: false }).group, 'wipe');
});

test('the answer says what would be lost and a safer way; Codex is refused, Claude is asked', () => {
  const body = { tool_name: 'Bash', cwd, tool_input: { command: 'git reset --hard' } }, o = { home, port: 7777, stateDir: `${home}/.brynfort` };
  const c = judgeTool(body, 'claude', o), out = c.answer.hookSpecificOutput;
  assert.equal(out.permissionDecision, 'ask'); assert.match(out.permissionDecisionReason, /haven’t committed\. To keep them, run git stash first\. Say yes only if you want this\.$/);
  assert.equal(judgeTool(body, 'codex', o).answer.hookSpecificOutput.permissionDecision, 'deny');
  assert.equal(judgeTool(body, 'claude', { ...o, work: false }), null);
});

test('odd and very long input: no crash, and quick', () => {
  for (const c of ['"', "'", '$(', '`', '\\', '<<EOF', 'git', 'git push', 'rm', 'rm -rf', 'psql', 'ssh', 'xargs', 'sudo', 'bash -c', 'docker', 'find', 'cd', '((((', '"$(', 'kubectl delete', '\u00019\u0001', 'psql \u00019\u0001', '$($($($($($($(x)))))))']) assert.doesNotThrow(() => sh(c), c);
  for (const [name, c] of Object.entries({ words: 'a '.repeat(50000), quotes: `'a' `.repeat(25000), subs: '$('.repeat(50000), ticks: '`a` '.repeat(25000), docs: '<<A '.repeat(25000), lines: 'cat <<A\n'.repeat(12000), sql: `psql -c "${"alter table x ' ".repeat(7000)}"`, comments: `psql -c "${'/* '.repeat(30000)}"`, parts: 'git x;'.repeat(20000), slashes: `rm -rf ${'/'.repeat(100000)}x`, blank: `psql -c "${'\n'.repeat(60000)}x"`, spaces: `psql -c "${' '.repeat(100000)}x"` })) {
    const t = process.hrtime.bigint(); require('../lib/security/work.js').losesWork(c, { home, cwd }); const ms = Number(process.hrtime.bigint() - t) / 1e6;
    assert.ok(ms < 400, `${name}: ${Math.round(ms)} ms`);
  }
});
