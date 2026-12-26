# dsh-plugin-image-gen

[English](README.md) | 中文

DeepSeek Harness 的独立生图工具（`generate_image`）。它调用兼容 OpenAI 的 `/images/generations` 接口，将生成的图片直接写入当前工作区。优先使用 `DSH_IMAGE_GEN_API_KEY`，未设置时使用 `OPENAI_API_KEY`。
