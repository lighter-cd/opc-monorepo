/**
 * 通知基建：把流水线事件推送到飞书自定义机器人。
 *
 * 供派发器（dev）、执行器（dev-worker）、巡检器（supervise）共用；各角色发出的消息都通过
 * `buildTag(projectName, role)` 带上 `[opc-agent][项目名][角色名]` 前缀以便区分。
 *
 * - webhook 来自 `OPC_FEISHU_WEBHOOK`（见 src/config.ts）；**未配置时降级为打印到 stdout**，
 *   绝不阻断主流程。
 * - 同类事件去重：同一 key 在 TTL 内只推一次，避免频繁触发刷屏。
 */

import { getConfig } from "../config.ts";
import { createHmac } from "node:crypto";

/** 同一 key 在该毫秒数内只推送一次。 */
const DEDUP_TTL_MS = 60_000;
const lastSent = new Map<string, number>();

export interface NotifyResult {
  sent: boolean;
  reason?: string;
}

/**
 * 统一的消息前缀：`[opc-agent][项目名][角色名]`。
 * 派发器、执行器、巡检员等各角色发出的飞书消息都用它标明身份，便于在群里区分。
 */
export function buildTag(projectName: string, role: string): string {
  return `[opc-agent][${projectName}][${role}]`;
}

/**
 * 推送一条富文本消息到飞书。
 * @param title 标题（消息首行）。
 * @param text 正文。
 * @param dedupKey 去重键；同一键在 TTL 内重复调用会被跳过。
 */
export async function sendFeishu(
  title: string,
  text: string,
  dedupKey?: string,
): Promise<NotifyResult> {
  const key = dedupKey ?? `${title}|${text}`;
  const now = Date.now();
  const prev = lastSent.get(key);
  if (prev !== undefined && now - prev < DEDUP_TTL_MS) {
    return { sent: false, reason: "dedup" };
  }

  const webhook = getConfig().feishuWebhook;
  const content = `${title}\n${text}`;
  if (!webhook) {
    // 未配置 webhook：降级为 stdout，保证巡检员在无通知渠道时仍可观测。
    console.log(`[notify] ${content}`);
    lastSent.set(key, now);
    return { sent: false, reason: "no-webhook" };
  }

  // 组装消息体。若配置了「签名密钥」（机器人开启了签名校验），按飞书官方算法附上
  // timestamp + sign：sign = base64(HMAC-SHA256(`${timestamp}\n${secret}`, secret))。
  const body: Record<string, unknown> = {
    msg_type: "text",
    content: { text: content },
  };
  const secret = getConfig().feishuSecret;
  if (secret) {
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const stringToSign = `${timestamp}\n${secret}`;
    // 注意：本机器人采用「非标准」签名算法（与飞书官方示例相反）。
    // 对应官方 PHP：hash_hmac('sha256', '', $stringToSign, true)
    //   —— key 为 `${timestamp}\n${secret}`，待签名数据为空字符串。
    const sign = createHmac("sha256", stringToSign).update("").digest("base64");
    body.timestamp = timestamp;
    body.sign = sign;
  }

  try {
    const res = await fetch(webhook, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const respText = await res.text().catch(() => "");
    if (!res.ok) {
      console.warn(`[notify] 飞书推送失败: ${res.status} ${respText.slice(0, 200)}`);
      return { sent: false, reason: `http-${res.status}` };
    }
    // 飞书即便业务失败也返回 HTTP 200（如 code 19021 签名校验失败），必须解析响应体。
    let code: number | undefined;
    try {
      code = (JSON.parse(respText) as { code?: number }).code;
    } catch {
      /* 非 JSON 响应，忽略 code 判定 */
    }
    if (code !== undefined && code !== 0) {
      console.warn(`[notify] 飞书推送被拒: code=${code} ${respText.slice(0, 200)}`);
      return { sent: false, reason: `feishu-${code}` };
    }
    lastSent.set(key, now);
    return { sent: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[notify] 飞书推送异常: ${msg}`);
    return { sent: false, reason: msg };
  }
}
