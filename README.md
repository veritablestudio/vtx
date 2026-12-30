<p align="center">
  <br />
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/logo-dark.png" />
    <img src=".github/logo-light.png" alt="vtx" height="60" />
  </picture>
  <br />
  <br />
</p>

# vtx

A small coding agent for your Mac's terminal. It talks to the models with your
own API keys, and keeps your threads on your Mac.

> **vtx runs commands and changes files without asking first.** There is no
> sandbox. Use it in folders you have in git, so you can undo what it does.

## Set it up

You need a Mac, [Node 26](https://nodejs.org) or later and
[pnpm](https://pnpm.io). In your copy of this repo:

```sh
pnpm install
cp .env.example .env
mkdir -p ~/.local/bin
ln -s "$PWD/bin/vtx" ~/.local/bin/vtx
```

`~/.local/bin` has to be on your `PATH`.

Then put your keys in `.env`. One model key is enough: vtx only lists the models
you have a key for.

| Key                 | For                           |
| ------------------- | ----------------------------- |
| `ANTHROPIC_API_KEY` | Claude                        |
| `OPENAI_API_KEY`    | GPT                           |
| `GOOGLE_API_KEY`    | Gemini                        |
| `GROK_API_KEY`      | Grok                          |
| `TOGETHER_API_KEY`  | DeepSeek, GLM, Kimi and Qwen  |
| `PARALLEL_API_KEY`  | Searching and reading the web |

Git ignores `.env`. vtx doesn't pass the keys in it to the commands the agent
runs, but the agent can read any file you can, and keys you export in your shell
do reach its commands.

## Use it

```sh
vtx                    # a new thread, about the folder you're in
vtx --continue         # this folder's last thread
vtx --model grok-4.7   # another model
vtx web --help         # search and read the web
```

In the chat, type `/` to see the commands: pick another model, see what you
spent, go back to a thread, or compact a long one. Esc stops a reply.

Threads are saved in `~/.vtx/threads`. What you send, and what the agent reads,
goes to the provider of the model you picked.

## Work on it

```sh
pnpm check   # formatting, lint and types
pnpm test
```

- `src/app`: where the `vtx` command starts
- `src/domain/model`: the models and their prices
- `src/domain/tool`: read, write, edit and bash
- `src/domain/web`: `vtx web`
- `src/domain/thread`: threads, the agent loop and the chat

## License

[MIT](LICENSE)
