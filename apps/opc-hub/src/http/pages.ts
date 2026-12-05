import { escapeHtml } from './respond.js';

function shell(title: string, body: string): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)} · OPC Hub</title>
<style>
  :root { color-scheme: dark; --bg:#0b0f17; --panel:#121a26; --line:#243144; --text:#e6edf7; --muted:#8a9ab0; --accent:#5aa9ff; --ok:#3ecf8e; --warn:#f5b85b; --bad:#ff6b6b; }
  * { box-sizing: border-box; }
  body { margin:0; min-height:100vh; display:grid; place-items:center; background:radial-gradient(900px 500px at 20% -10%, #17253a, transparent), var(--bg); color:var(--text); font:15px/1.6 ui-sans-serif, system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; padding:24px; }
  .card { width:min(560px, 100%); background:var(--panel); border:1px solid var(--line); border-radius:16px; padding:28px; box-shadow:0 24px 60px rgb(0 0 0 / 35%); }
  .brand { display:flex; align-items:center; gap:10px; color:var(--muted); font-size:13px; letter-spacing:.12em; text-transform:uppercase; }
  .dot { width:8px; height:8px; border-radius:999px; background:var(--accent); box-shadow:0 0 12px var(--accent); }
  h1 { font-size:22px; margin:16px 0 8px; line-height:1.3; }
  p { color:var(--muted); margin:8px 0; }
  dl { display:grid; grid-template-columns:120px 1fr; gap:8px 14px; margin:18px 0; padding:14px; background:#0d1520; border:1px solid var(--line); border-radius:10px; font-size:13px; }
  dt { color:var(--muted); } dd { margin:0; word-break:break-all; }
  .actions { display:flex; gap:10px; margin-top:20px; flex-wrap:wrap; }
  button, .button { border:1px solid var(--line); border-radius:10px; padding:10px 18px; font:inherit; cursor:pointer; background:#1a2637; color:var(--text); }
  button.primary { background:linear-gradient(180deg,#2e7dd4,#2367b3); border-color:#3c8bdc; }
  button.danger { background:#2a1a1f; border-color:#5a2a33; color:#ffb3b3; }
  input { width:100%; padding:11px 13px; border-radius:10px; border:1px solid var(--line); background:#0d1520; color:var(--text); font:inherit; letter-spacing:.12em; text-transform:uppercase; }
  .hint { font-size:12px; color:var(--muted); margin-top:6px; }
  .error { color:#ffb3b3; background:#2a1a1f; border:1px solid #5a2a33; padding:10px 12px; border-radius:10px; margin:14px 0; }
  .success { color:#9df0c8; background:#10241d; border:1px solid #1f5a44; padding:10px 12px; border-radius:10px; margin:14px 0; }
  code { font-family:ui-monospace, SFMono-Regular, Menlo, monospace; background:#0a111b; padding:2px 6px; border-radius:6px; }
  a { color:var(--accent); }
</style>
</head>
<body>
<main class="card">
  <div class="brand"><span class="dot"></span><span>OPC Hub · Agent Bridge</span></div>
  ${body}
</main>
</body>
</html>`;
}

export function renderAuthorizePage(params: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
}): string {
  return shell(
    '设备绑定授权',
    `<h1>允许这台设备接入平台？</h1>
     <p>一个 Agent Bridge 实例请求绑定到本平台。确认后，它会以出站 WebSocket 保持连接，并只在你的授权范围内接收任务。</p>
     <dl>
       <dt>客户端</dt><dd>${escapeHtml(params.clientId)}</dd>
       <dt>回调地址</dt><dd>${escapeHtml(params.redirectUri)}</dd>
       <dt>PKCE</dt><dd><code>S256</code> ${escapeHtml(params.codeChallenge.slice(0, 16))}…</dd>
     </dl>
     <form method="post" action="/bridge/authorize">
       <input type="hidden" name="client_id" value="${escapeHtml(params.clientId)}" />
       <input type="hidden" name="code_challenge" value="${escapeHtml(params.codeChallenge)}" />
       <input type="hidden" name="code_challenge_method" value="S256" />
       <input type="hidden" name="redirect_uri" value="${escapeHtml(params.redirectUri)}" />
       <input type="hidden" name="state" value="${escapeHtml(params.state)}" />
       <div class="actions">
         <button class="primary" type="submit" name="decision" value="approve">确认绑定</button>
         <button class="danger" type="submit" name="decision" value="deny">取消</button>
       </div>
     </form>
     <p class="hint">只应在你自己的机器上确认。平台默认只监听回环地址。</p>`,
  );
}

export function renderNoticePage(title: string, message: string, kind: 'error' | 'success' = 'error'): string {
  const className = kind === 'success' ? 'success' : 'error';
  return shell(
    title,
    `<h1>${escapeHtml(title)}</h1>
     <div class="${className}">${escapeHtml(message)}</div>
     <p class="hint">可以关闭此页面。遇到问题时请回到终端查看 bridge 日志。</p>`,
  );
}

export function renderDevicePage(options: {
  userCode?: string;
  error?: string;
  success?: boolean;
}): string {
  const error = options.error ? `<div class="error">${escapeHtml(options.error)}</div>` : '';
  if (options.success) {
    return shell(
      '设备码已确认',
      `<h1>设备码已确认</h1>
       <div class="success">授权完成，可以关闭此页面。bridge 会在下一次轮询时拿到设备令牌。</div>
       <p class="hint">若 bridge 已经退出，请重新运行 <code>agent-bridge connect ... --no-browser</code>。</p>`,
    );
  }
  return shell(
    '输入设备码',
    `<h1>输入设备码</h1>
     <p>bridge 在无法打开浏览器时会打印一个短码。在这里输入并确认。</p>
     ${error}
     <form method="post" action="/bridge/device">
       <input name="user_code" autocomplete="one-time-code" placeholder="ABCD-EFGH" value="${escapeHtml(options.userCode ?? '')}" maxlength="9" required autofocus />
       <div class="actions"><button class="primary" type="submit">确认设备</button></div>
     </form>
     <p class="hint">设备码 10 分钟内有效，且只能使用一次。</p>`,
  );
}
