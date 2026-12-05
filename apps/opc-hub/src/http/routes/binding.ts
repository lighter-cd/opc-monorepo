import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Config } from '../../config.js';
import { PublicError } from '../../errors.js';
import { readForm, readJson, redirect, sendError, sendHtml, sendJson } from '../respond.js';
import { renderAuthorizePage, renderDevicePage, renderNoticePage } from '../pages.js';
import { parseAuthorizeParams, type BindingService } from '../../services/binding.js';

export interface BindingRouteDeps {
  config: Config;
  binding: BindingService;
}

export async function handleBindingRoute(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  deps: BindingRouteDeps,
): Promise<boolean> {
  const path = url.pathname;
  const method = req.method ?? 'GET';

  if (path === '/bridge/authorize' && method === 'GET') {
    try {
      const params = parseAuthorizeParams(url);
      sendHtml(
        res,
        200,
        renderAuthorizePage({
          clientId: params.clientId,
          redirectUri: params.redirectUri,
          state: params.state,
          codeChallenge: params.codeChallenge,
        }),
      );
    } catch (error) {
      const message = error instanceof PublicError ? error.message : '授权链接无效';
      sendHtml(res, 400, renderNoticePage('授权链接无效', message));
    }
    return true;
  }

  if (path === '/bridge/authorize' && method === 'POST') {
    try {
      const form = await readForm(req);
      const params = parseAuthorizeParams(
        new URL(`/bridge/authorize?${form.toString()}`, 'http://localhost'),
      );
      const deny = form.get('decision') === 'deny';
      const target = new URL(params.redirectUri);
      target.searchParams.set('state', params.state);
      if (deny) {
        target.searchParams.set('error', 'access_denied');
        redirect(res, target.toString());
        return true;
      }
      const code = deps.binding.createAuthorizationCode(params);
      target.searchParams.set('code', code);
      redirect(res, target.toString());
    } catch (error) {
      const message = error instanceof PublicError ? error.message : '授权失败';
      sendHtml(res, 400, renderNoticePage('授权失败', message));
    }
    return true;
  }

  if (path === '/bridge/device' && method === 'GET') {
    sendHtml(
      res,
      200,
      renderDevicePage({
        ...(url.searchParams.get('user_code')
          ? { userCode: url.searchParams.get('user_code') as string }
          : {}),
      }),
    );
    return true;
  }

  if (path === '/bridge/device' && method === 'POST') {
    try {
      const form = await readForm(req);
      const code = form.get('user_code') ?? '';
      deps.binding.confirmUserCode(code);
      sendHtml(res, 200, renderDevicePage({ success: true }));
    } catch (error) {
      const message = error instanceof PublicError ? error.message : '验证码确认失败';
      sendHtml(res, 400, renderDevicePage({ error: message }));
    }
    return true;
  }

  if (path === '/api/bridge/token' && method === 'POST') {
    try {
      sendJson(res, 200, deps.binding.exchangeToken(await readJson(req)));
    } catch (error) {
      sendError(res, error);
    }
    return true;
  }

  if (path === '/api/bridge/device-code' && method === 'POST') {
    try {
      sendJson(res, 200, deps.binding.createDeviceCode(await readJson(req)));
    } catch (error) {
      sendError(res, error);
    }
    return true;
  }

  if (path === '/api/bridge/device-token' && method === 'POST') {
    try {
      sendJson(res, 200, deps.binding.pollDeviceToken(await readJson(req)));
    } catch (error) {
      sendError(res, error);
    }
    return true;
  }

  return false;
}
