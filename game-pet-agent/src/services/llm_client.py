"""SiliconFlow chat/completions client with retries (extracted from main.py)."""

from __future__ import annotations

import logging
import time
from dataclasses import dataclass
from typing import Any, Callable

import requests

logger = logging.getLogger(__name__)

API_BASE_URL = "https://api.siliconflow.cn/v1/chat/completions"
API_CONNECT_TIMEOUT = 15
API_READ_TIMEOUT = 180
API_RETRY_COUNT = 2
API_RETRY_BACKOFF_SEC = 3.0
DEFAULT_MODEL = "deepseek-ai/deepseek-vl2"


@dataclass
class ChatCompletionResult:
    """Parsed API response."""

    content: str
    raw: dict[str, Any]
    model: str


class SiliconFlowClient:
    """POST chat/completions with connection/read timeouts and retry on transient errors."""

    def __init__(
        self,
        api_key: str,
        model: str = DEFAULT_MODEL,
        base_url: str = API_BASE_URL,
        connect_timeout: float = API_CONNECT_TIMEOUT,
        read_timeout: float = API_READ_TIMEOUT,
        retry_count: int = API_RETRY_COUNT,
        retry_backoff_sec: float = API_RETRY_BACKOFF_SEC,
        temperature: float = 0.2,
        max_tokens: int = 960,
        on_retry: Callable[[int, BaseException], None] | None = None,
    ) -> None:
        self.api_key = api_key.strip()
        self.model = model.strip() or DEFAULT_MODEL
        self.base_url = base_url
        self.timeout = (connect_timeout, read_timeout)
        self.retry_count = retry_count
        self.retry_backoff_sec = retry_backoff_sec
        self.temperature = temperature
        self.max_tokens = max_tokens
        self.on_retry = on_retry

    def chat_completion(
        self,
        messages: list[dict[str, Any]],
        *,
        temperature: float | None = None,
        max_tokens: int | None = None,
        stream: bool = False,
    ) -> ChatCompletionResult:
        payload = {
            "model": self.model,
            "messages": messages,
            "temperature": temperature if temperature is not None else self.temperature,
            "max_tokens": max_tokens if max_tokens is not None else self.max_tokens,
            "stream": stream,
        }
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }

        resp: requests.Response | None = None
        last_err: BaseException | None = None
        for attempt in range(self.retry_count + 1):
            try:
                resp = requests.post(
                    self.base_url,
                    headers=headers,
                    json=payload,
                    timeout=self.timeout,
                )
                break
            except (requests.ReadTimeout, requests.ConnectionError) as err:
                last_err = err
                if attempt >= self.retry_count:
                    raise
                if self.on_retry:
                    self.on_retry(attempt + 1, err)
                else:
                    logger.warning(
                        "[AI] timeout/connection failed, retry in %.0fs (%d/%d): %s",
                        self.retry_backoff_sec,
                        attempt + 1,
                        self.retry_count,
                        err,
                    )
                time.sleep(self.retry_backoff_sec)

        if resp is None:
            raise RuntimeError("API 请求未返回响应") from last_err

        if resp.status_code >= 400:
            raise requests.HTTPError(
                f"API 请求失败 HTTP {resp.status_code}",
                response=resp,
            )

        data = resp.json()
        content = data["choices"][0]["message"]["content"]
        if isinstance(content, list):
            content = "".join(
                part.get("text", "") if isinstance(part, dict) else str(part)
                for part in content
            )
        return ChatCompletionResult(content=str(content), raw=data, model=self.model)

    @staticmethod
    def image_message(
        screenshot_b64: str,
        user_text: str,
        *,
        detail: str = "low",
        mime: str = "jpeg",
    ) -> list[dict[str, Any]]:
        """Build a two-part user message (image + text) for VLM calls."""
        return [
            {
                "role": "user",
                "content": [
                    {
                        "type": "image_url",
                        "image_url": {
                            "url": f"data:image/{mime};base64,{screenshot_b64}",
                            "detail": detail,
                        },
                    },
                    {"type": "text", "text": user_text},
                ],
            }
        ]
