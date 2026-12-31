# Komit

[![VS Marketplace](https://img.shields.io/badge/VS_Marketplace-ariefsn.komit-0098FF?logo=visualstudiocode&logoColor=white)](https://marketplace.visualstudio.com/items?itemName=ariefsn.komit)
[![Open VSX](https://img.shields.io/badge/Open_VSX-ariefsn.komit-A60EE5?logo=eclipseide&logoColor=white)](https://open-vsx.org/extension/ariefsn/komit)

Commit messages and PR descriptions written from your actual changes, using whatever AI provider you already have. Work from a panel next to your code or from the terminal, or let Claude Code, Codex or any other AI agent do it through Komit, with you confirming each commit.

```text
feat(PAP-51): add commit message generation

- Wire the generate button into the Source Control toolbar
- Add cli, openai and anthropic provider classes
- Keep API keys in the system keychain, never in settings.json
```

## Privacy

- **Your changes go to whichever provider you configure, and only when you ask for something to be written:** a commit message, a pull request, or the name of a branch, stash or tag. A local model keeps them on your machine. A hosted API receives them, and so does the service behind a CLI such as `claude` or `codex`. Before the first request, the extension tells you where it is sending things and waits for you to agree.
- **Zero telemetry.** No analytics, no usage pings, no crash reporting.
- **API keys live in the OS keychain**: the macOS Keychain, a Linux keyring through `secret-tool`, or a file that Windows encrypts for your account (DPAPI). You set one once and every editor on the machine can use it. Other programs that run as you can ask the system for it too, which editor-only storage makes harder. Without a keychain, a key stays in the editor's own `SecretStorage`. Keys are never written to a settings file or a log, or passed as a program argument.
- **Secret files are excluded by default.** `.env`, `*.pem`, `*.key`, `id_rsa` and friends never leave your machine. Exclusions only go so far, though. A password pasted into an ordinary source file still gets sent.
- **AI agents never see your API keys.** They talk to the `komit` command, which reaches the editor over a local socket that only your user account can open, never over the network. Both live in `~/.komit`.
- **Komit pushes only when you ask:** with **Push**, **Commit & Push** or **Push Tags**, or when you create a PR or MR from a branch the remote does not have yet. It asks before a branch goes to a remote for the first time, and it never force-pushes. AI agents can only push as part of a PR you confirm.

## Getting started

1. Run **Komit: Open Panel**. Komit opens as a tab in the right-hand side bar, next to Claude Code or Codex if you use those.

   ![The Commit tab with a generated message](https://raw.githubusercontent.com/ariefsn/vsce-komit/main/assets/showcase/panel-commit.png)

2. Stage some changes with **+**, then click **Generate**.
3. Pick a provider the first time. Any AI CLI already on your `PATH` (`claude`, `codex`, `gemini`, `opencode`) shows up first and needs no API key, because it uses the CLI's own login. The ones you do not have sit lower in the list, under **CLI agents (not detected on PATH)**.

   ![Choosing a provider on first run](https://raw.githubusercontent.com/ariefsn/vsce-komit/main/assets/showcase/select-provider-engine.png)

4. Edit the message if you want, then click **Commit**.

If the message misses the point, click **Regenerate** for a different take on the same changes. It is the same button as **Generate**, once there is text in the box. You can also type what the change is for yourself, and Komit works from that instead.

Prefer the Source Control view? The Komit icon in its toolbar, a circle on a line, fills the same commit box.

![The Komit button in the Source Control toolbar](https://raw.githubusercontent.com/ariefsn/vsce-komit/main/assets/showcase/commit-button.png)

Nothing below this line is required.

## The Komit panel

Everything Komit does is in five tabs.

| Tab | What it is for |
| --- | --- |
| **Commit** | Stage and unstage files or whole folders, open their diffs, generate a message and commit. Push, pull, switch branches, stash and resolve conflicts. The message is the same one as in Source Control. |
| **PR** | Pick the base branch, generate the title and description, copy them, or create the PR or MR. |
| **Graph** | Look through and search the history of all branches, and create, push and delete tags. |
| **Providers** | Add, edit, switch and delete providers. |
| **Settings** | Connect AI agents and decide what they may do, edit the prompt and signature, and reach every other setting. |

The arrow next to **Commit** has more:

- **Commit & Push** sends the branch right after the commit. A notification tells you when it is done, with a button to create the PR or MR.
- **Commit (Amend)** adds what is staged to the last commit. The text in the box becomes its message; an empty box keeps the one it has.
- **Commit (No Hooks)** skips every Git hook, for when one is broken. `git commit --no-verify` still runs some of them; this does not. Komit offers it when a hook stops a commit. AI agents cannot ask for it.
- **Undo Last Commit** stages the changes of that commit again and puts its message back in the box.

Amend and undo refuse a commit that is already on a remote, a merge commit, and anything while a merge or rebase is in progress. Komit goes by what your last fetch saw.

The card at the top is for the branch and its remote:

- **Pull** and **Push** show how many commits are waiting. Push never forces: when the remote is ahead, it stops and says so. If a `pre-push` hook is broken, Komit offers to skip it, except where Git LFS needs it.
- When both sides have new commits, **Pull** follows your `pull.rebase` and `pull.ff` settings, and asks whether to merge or rebase if you have none.
- Pick a branch from the list to switch, remote ones included, or type a new name to create it. If your changes are in the way, Komit offers to stash them first.
- The **⋯** menu has **Fetch** and **New Branch…**, which can name the branch after your changes.

Below the changed files:

- **Discard** (the curved arrow on a file, a folder or all of **Changes**) asks first. New files go to the Trash, and changes to the others can be undone from the notification. Staged changes stay.
- **Split Commits…**, in the menu next to **Commit**, divides your changes into several commits. Each gets a card: edit its message, move files to another commit, change the order, then commit one or all. Cards fold to their title, and the files show as a list or a tree. Files that were not shown to the provider, such as `.env` and lock files, are listed apart and stay uncommitted until you move them.
- **Stashes** puts changes away under a name, which Komit can suggest: tracked files, new ones too, or only what is staged. Start with **Stash…** in the **⋯** menu; the card itself is only there while you have stashes. Click a stash to see its files, then apply, pop or drop it. A stash that does not fit is always kept, and a dropped one can be undone.
- **Conflicts** shows up while a merge, rebase, cherry-pick or revert waits for you. Click a file to resolve it, tick it off, then **Continue**, or **Abort** to go back.

Changed files are grouped by folder, with the icons of your editor's file icon theme. The icon next to **Staged** and **Changes** switches between that tree and a flat list, for the files in a stash or a commit too, and so does `komit.panel.fileView`. The arrows beside it collapse or expand every folder at once.

![Changes divided into three commits](https://raw.githubusercontent.com/ariefsn/vsce-komit/main/assets/showcase/panel-split.png)

The **Graph** tab shows the history:

- **All branches**, or only yours, with a line in its own color for each. A ring instead of a dot is a commit that is not pushed yet.
- Click a commit for its full message and its files, and a file for what changed in it. From there you can also copy its SHA or tag it.
- **Tags** lists your tags. Open it to see which of them the remote has. **Create Tag** makes one at the last commit or at the one you clicked, and can write its message from the commits since the tag before.
- Search by message, author or SHA. This goes through the whole history, on all branches or just yours.
- Pushing and deleting tags always asks first. A tag that the remote has for something else is never replaced, and Komit tells you when pushing one may start a release.

![The Graph tab with the search and one commit open](https://raw.githubusercontent.com/ariefsn/vsce-komit/main/assets/showcase/panel-graph.png)

With several repositories open, a picker at the top says which one you are working on and how many changes each has.

The right-hand side bar needs VS Code 1.106 or newer. In older versions, Komit has its own icon in the activity bar instead.

## Use Komit from any AI agent

Ask your agent to commit, and it can use Komit: your provider, your prompt, your conventions, and your say before anything is committed.

Run **Komit: Connect AI Agents** and tick the ones you use. Untick one to disconnect it. Komit shows what it will change before changing it.

![Choosing which AI agents to connect](https://raw.githubusercontent.com/ariefsn/vsce-komit/main/assets/showcase/connect-agents.png)

| Agent | How it connects |
| --- | --- |
| Claude Code, Codex, Gemini CLI | Through their own `mcp add` command, for all your projects |
| Cursor | An entry in `~/.cursor/mcp.json` |
| Agent modes built into the editor, such as Copilot | Nothing to do, in versions that support MCP servers from extensions |
| Anything else (OpenCode, Cline, Windsurf, …) | **Another agent…** copies the MCP configuration, or instructions for agents that can only run commands |

Start a new agent session afterwards. With the repository open in the editor, the agent talks to Komit there. Without an editor it works too, see [who can commit what](https://github.com/ariefsn/vsce-komit/blob/main/CLI.md#who-can-commit-what).

### You confirm every commit

When an agent wants to commit, the editor shows you the exact message first. For several commits at once, it shows all of them.

![Confirming a commit an agent asked for](https://raw.githubusercontent.com/ariefsn/vsce-komit/main/assets/showcase/agent-commit-confirm.png)

This works the same for every agent, even one that is set to approve its own actions. If the staged files change after the message was written, Komit refuses to commit. To change what agents may do, set `komit.agent.commit` and `komit.agent.createPr`:

- `ask` shows the text and waits for you. This is the default.
- `allow` relies on the agent's own permission prompt.
- `never` lets agents write text, but not commit or create anything.

These are user settings, so a repository cannot change them.

### Tools and commands

| MCP tool | Shell command | What it does |
| --- | --- | --- |
| `komit_generate_commit` | `komit message` | Writes a message for the staged changes |
| `komit_split` | `komit split` | Divides the changes into several commits |
| `komit_commit` | `komit commit` | Commits them, after you agree |
| `komit_generate_pr` | `komit pr` | Writes a PR title and description |
| `komit_create_pr` | `komit pr create` | Creates the PR or MR |

## Use Komit in the terminal

The same Komit, with no editor open: your settings, API keys and prompts are shared with it.

![Writing a message and committing it from the terminal](https://raw.githubusercontent.com/ariefsn/vsce-komit/main/assets/showcase/terminal.png)

| Command | What it does |
| --- | --- |
| `komit` | Writes a message for the staged changes, then lets you commit, edit or regenerate it |
| `komit message` | Only prints the message, so you can pipe it |
| `komit commit` | Like `komit`, with options: `-a`, `-m`, `--amend`, `--no-hooks`, `--push`, `--hint` |
| `komit split` | Divides your changes into several commits, for you to go over first |
| `komit undo` | Takes the last commit back and leaves its changes staged |
| `komit push` | Pushes the branch, and asks before publishing a new one. Never forces |
| `komit pull`, `komit fetch`, `komit switch` | Sync and change branches |
| `komit stash`, `komit discard` | Put changes away, bring them back, or throw them away |
| `komit graph`, `komit tag` | Look at the history, and manage tags |
| `komit pr` | Prints a PR title and description |
| `komit pr create` | Shows them, then creates the PR or MR |
| `komit config` | Shows and changes your settings |
| `komit provider` | Shows, adds and changes providers and their API keys |
| `komit completion` | Says how to set up completion with Tab |

The command is at `~/.komit/bin/komit` (`komit.cmd` on Windows) and needs no Node.js of its own. To type just `komit`, run **Komit: Install 'komit' Command in PATH**. Or, with completion, in **Oh My Zsh**:

```sh
ln -s ~/.komit/shell/zsh "${ZSH_CUSTOM:-$HOME/.oh-my-zsh/custom}/plugins/komit"
```

Then add `komit` to the `plugins=(...)` in `~/.zshrc` and open a new terminal. For plain zsh and bash, see [the command line guide](https://github.com/ariefsn/vsce-komit/blob/main/CLI.md#install). It also covers every option, exit codes, JSON output, scripts, and what agents and unknown repositories may do.

## Commands

- Komit: Open Panel
  > Everything below, in one place.
- Komit: Refresh Panel
  > Load the panel again and read everything anew. Also the button at the top right of the panel.
- Komit: Connect AI Agents
  > Let Claude Code, Codex, Cursor and others use Komit.
- Komit: Install 'komit' Command in PATH
  > Make `komit` work in every terminal, or take it away again.
- Komit: Generate Commit Message
  > Write a message from the staged changes. This is what the toolbar button runs.
- Komit: Regenerate Commit Message
  > Ask again for a different take.
- Komit: Stash, Apply Latest Stash, Pop Latest Stash, Discard All Changes
  > For changes you do not want in the way, or at all.
- Komit: Continue Merge or Rebase, Abort Merge or Rebase
  > Once conflicts are resolved, or to go back.
- Komit: Show Output
  > Errors in full, and what was synced.
- Komit: Push, Pull, Fetch, Switch Branch
  > The same as in the card at the top of the panel.
- Komit: Commit & Push, Commit (Amend), Commit (No Hooks), Undo Last Commit
  > The same as in the menu next to **Commit**.
- Komit: Generate PR Description
  > Write a PR title and description for the whole branch.
- Komit: Configure
  > Every setting in one list, each showing its current value.
- Komit: Select Provider
  > Switch providers, or add one.
- Komit: Select Model
  > Pick a model for the active provider.
- Komit: Manage Providers
  > Rename a provider, change its API key, base URL or model, or delete it.
- Komit: Edit Prompt
  > Customize the instructions, for you or for the repository.
- Komit: Edit Signature
  > Add trailers such as `Co-authored-by`.
- Komit: Open Settings
  > Jump to the settings page.

![The Komit commands in the Command Palette](https://raw.githubusercontent.com/ariefsn/vsce-komit/main/assets/showcase/pr-generation.png)

## Providers

| Class | How it talks | Auth | Works with |
| --- | --- | --- | --- |
| `cli` | Spawns the binary, context over stdin | The CLI's own login, so no API key | `claude`, `codex`, `gemini`, `opencode` |
| `openai` | `POST {baseUrl}/chat/completions` | Bearer token | OpenAI, OpenRouter, Groq, DeepSeek, GLM (Zhipu), SumoPod, Ollama, LM Studio |
| `anthropic` | `POST {baseUrl}/v1/messages` | `x-api-key` | Anthropic API |

Those are the profiles that ship ready to use. The `openai` class takes any base URL, though, so anything OpenAI-compatible works too, Together and vLLM included. Add one through **Komit: Select Provider → Add custom provider…**

Keep as many as you like and switch in one command. A cheap fast model for routine commits, something stronger when it matters.

Commit messages and pull requests can each have a provider of their own, so a cheap model writes the first and a stronger one the second. Choose them below the list in the **Providers** tab, or with `komit.commitProvider` and `komit.prProvider`. **Same as active** is the default.

To fix a mistyped or rotated API key, rename a provider, point it at a different base URL, or remove it, open the **Providers** tab, or run **Komit: Manage Providers**. Renaming keeps the stored key. Deleting a provider also removes its key from the OS keychain, for every editor.

![The Providers tab with one provider open](https://raw.githubusercontent.com/ariefsn/vsce-komit/main/assets/showcase/panel-providers.png)

**Komit: Select Provider** switches without opening the panel:

![Switching the active provider](https://raw.githubusercontent.com/ariefsn/vsce-komit/main/assets/showcase/select-provider.png)

Defaults aim at the cheapest model that still writes something good. Change it with **Komit: Select Model**, which lists whatever the provider offers:

![Picking a model](https://raw.githubusercontent.com/ariefsn/vsce-komit/main/assets/showcase/select-model.png)

If an endpoint has no model catalogue, the picker quietly falls back to typing the name yourself.

## Pull requests

### Create a PR or MR

The **PR** tab writes the title and description, and can create the request for you: a pull request on GitHub, a merge request on GitLab.

![The PR tab with a generated description](https://raw.githubusercontent.com/ariefsn/vsce-komit/main/assets/showcase/panel-pr.png)

Creating uses the official command-line tools, so install the one for your host and log in once:

- GitHub: [`gh`](https://cli.github.com), then `gh auth login`
- GitLab: [`glab`](https://docs.gitlab.com/cli/), then `glab auth login`

Self-hosted servers work too, as long as `gh` or `glab` is logged in to them. If the branch is not on the remote yet, Komit pushes it as part of the same confirmation. If the branch already has an open request, you get its link instead of a second one. Creating a request from a fork is not supported yet.

**Without `gh` or `glab`, descriptions still work.** Use **Copy title** and **Copy description**, and paste them into the web form of any host.

### Descriptions from the Command Palette

**Komit: Generate PR Description** writes the title and body for a whole branch, opens it in a Markdown editor and copies it to the clipboard, so it works with the GitHub web UI, the `gh` CLI, or anything else.

It asks which branch to compare against, with the detected base already selected — press Enter to take it, or type to target `develop` or a release branch instead. Your choice is remembered per repository. In a workspace with several repositories it also asks which one, unless you launch it from that repository's `⋯` menu in the Source Control view, which is unambiguous.

```markdown
feat(PAP-51): rework auth with token refresh

## Summary
- Replaces session cookies with short-lived tokens so expiry no longer
  bounces users back to sign-in

## Changes
- Adds the login form, validation and error states
- Refreshes expired tokens in the auth interceptor
- Covers the refresh path and expiry boundary with unit tests
```

![A generated PR description open in the editor](https://raw.githubusercontent.com/ariefsn/vsce-komit/main/assets/showcase/pr-generation-result.png)

It reads your commits for the story, the file summary for scope, and the diff for detail. Changes are grouped by concern rather than listed file by file, so the description stays about the same length whether the branch touched 3 files or 30.

The diff comes from the merge base (`base...HEAD`), so anything that landed on the base branch after you branched off stays out of your description.

Base branch detection tries `origin/HEAD`, then `main`, `master` and `develop`. Pin it with `komit.baseBranch` if that guesses wrong. Whichever branch it picks gets named in the progress message, so a bad guess is visible rather than silent:

![Progress notification naming the base branch](https://raw.githubusercontent.com/ariefsn/vsce-komit/main/assets/showcase/pr-generation-start.png)

If your repository has a `.github/pull_request_template.md`, that structure gets filled in instead of the default sections.

## Configuring

Three routes, all equivalent:

- **Komit: Configure**, also in the panel's **Settings** tab, puts every setting in one list, with a scope switch at the top for user against workspace.
- **Settings UI**, searching for "Komit".
- **`settings.json`** directly.

Workspace settings give you per-repository values, so a work signature in one repo and a personal one in another needs nothing special. They stay with the repository and are not part of the settings [shared between editors](#shared-between-editors).

### Ticket scopes

If your branch names carry a ticket key, it becomes the scope on its own:

| Branch | Message |
| --- | --- |
| `feat/PAP-51-add-login` | `feat(PAP-51): add login form` |
| `feat/pap-51-add-login` | `feat(PAP-51): …`, uppercased |
| `main` | `fix(providers): …`, falling back to the code area |

The key gets pulled out of the branch name in code, so the model never has to guess at it. Adjust `komit.ticketPattern` for other trackers, or set `komit.scopeSource` to `ticket`, `path` or `none`.

### Message length

Bullet counts and line lengths are settings, so you can tune the shape without rewriting the prompt:

```jsonc
// one-line commits with no body
"komit.limits.bodyBullets": [1],

// roomier PR descriptions
"komit.limits.prChangesBullets": [4, 8]
```

A range like `[2, 4]` asks for two to four. A single number like `[3]` asks for exactly three.

`komit.limits.messageChars` caps the whole commit message. A provider can have a message length of its own too. The first one that is set counts:

1. `komit.limits.messageChars` in the workspace
2. **Message length** of the provider
3. `komit.limits.messageChars` in your user settings

### Reasoning models

A reasoning model can spend all its output tokens on thinking, before it writes anything. The error then has a **Raise Max Tokens** button. To make it think less, set **Reasoning effort** in the **Providers** tab. To turn thinking off, use **Extra body**, which sends more fields along with each request. Which field does that depends on the API. For GLM it is:

```json
{"thinking": {"type": "disabled"}}
```

The model, the prompt and the token budget cannot be replaced this way.

### Signatures

Add trailers with **Komit: Edit Signature**, which includes an option that reads your name and email straight from git config:

```jsonc
"komit.signature": [
  "Co-authored-by: Your Name <you@example.com>",
  "Refs: {{ticket}}"
]
```

This setting is the only source of trailers. Anything the model signs its own work with — a `Co-authored-by:` line, a `Signed-off-by:`, or a "Generated with" credit, which the CLI providers add out of habit — is stripped from commit messages and PR descriptions alike.

They get appended after generation, so the text is always exact and the model never has a chance to paraphrase it. A trailer whose variables resolve to nothing, like `Refs: {{ticket}}` on a branch with no ticket, gets dropped rather than committed half-empty. This is independent of git's own `git.alwaysSignOff`.

### Team conventions

Put a prompt in `.komit.md` at the repository root and it travels with the repo, so every contributor with the extension writes messages the same way. **Komit: Edit Prompt → Create `.komit.md`** creates it pre-filled with the current template, so you have something to edit rather than a blank file.

Templates support `{{diff}}`, `{{stat}}`, `{{recentCommits}}`, `{{branch}}`, `{{userHint}}`, `{{language}}`, `{{ticket}}` and `{{styleRules}}`.

> A custom template that leaves out `{{styleRules}}` takes full control of the format, and the style settings below stop applying to it. Include that variable if you want to keep them.

### Not using Conventional Commits?

Set `komit.conventionalCommits` to `false`. Messages then follow the style of your existing commits instead of forcing a `type(scope):` prefix.

## Settings

```jsonc
{
  // Message shape
  "komit.conventionalCommits": true,       // require a type(scope): prefix
  "komit.commitTypes": [/* feat, fix, … */], // add your own, e.g. hotfix
  "komit.bodyStyle": "bullets",            // bullets | prose | none
  "komit.scopeSource": "auto",             // auto | ticket | path | none
  "komit.ticketPattern": "[A-Za-z]{2,}[A-Za-z0-9]*-\\d+",
  "komit.ticketUppercase": true,
  "komit.language": "English",

  // Length
  "komit.limits.bodyBullets": [2, 4],
  "komit.limits.prSummaryBullets": [1, 2],
  "komit.limits.prChangesBullets": [3, 6],
  "komit.limits.bulletChars": 120,
  "komit.limits.subjectChars": 72,
  "komit.limits.messageChars": 0,          // whole message, 0 means no limit
  "komit.maxOutputTokens": 512,            // raise it for reasoning models

  // Prompt and signature
  "komit.prompt": "",                      // full template override
  "komit.signature": [],                   // git trailers

  // PR descriptions
  "komit.baseBranch": "",                  // empty means detect it
  "komit.prPrompt": "",                    // PR template override
  "komit.maxPrDiffBytes": 120000,          // branch diffs are bigger

  // What gets sent
  "komit.excludeGlobs": [/* secrets, lockfiles, generated, build output */],
  "komit.excludeGlobs.additional": [],     // append instead of replacing
  "komit.includeGlobs": [/* .env.example, … */],
  "komit.recentCommitCount": 10,
  "komit.maxDiffBytes": 60000,

  // Behaviour
  "komit.timeoutSeconds": 90,
  "komit.overwriteExistingMessage": false, // false means refine what you typed
  "komit.privacyNotice": "once",           // once | always | never

  // Panel
  "komit.panel.fileView": "tree",           // tree | list

  // AI agents, user settings only
  "komit.agent.commit": "ask",             // ask | allow | never
  "komit.agent.createPr": "ask",           // ask | allow | never

  // Providers, set through the commands rather than by hand
  "komit.providers": [],
  "komit.activeProvider": "",
  "komit.commitProvider": "",             // empty means the active one
  "komit.prProvider": ""
}
```

There is deliberately no setting that takes an API key. It would end up committed.

### Shared between editors

User settings are kept in `~/.komit/config.json` as well, so VS Code, VSCodium and other editors on the same machine use the same ones. Change a setting in any of them, or in the file, and the others follow, also when they were closed at the time. Workspace settings stay with their repository.

- The first editor creates the file. An editor whose settings differ asks once: **Use Shared Settings** or **Use This Editor's**. The side that loses is saved to `~/.komit/config.backup.json`. Until you answer, that editor keeps its own settings and keys.
- If a setting changed in both places, the shared one wins, and the **Komit** output panel says which. Providers are compared one by one, so adding one in each editor keeps both.
- Remote windows (SSH, containers, WSL) are left out. They keep using the editor's own settings and key storage.

## FAQ

**Do I have to set up my key again every time?**
No. It sits in your OS keychain and survives restarts. Every editor on the same machine shares it. You will re-enter it on a second machine, since Settings Sync does not sync secrets.

**I updated from 0.8.0. What happens to my keys?**
They move to the keychain the first time Komit starts. Each one is copied, read back to make sure, and only then removed from the editor. If the keychain already has a different key for the same provider, that one is used and the editor's copy is left alone. Going back to 0.8.0 means entering the keys again.

**Nothing is staged, so why is the button in Source Control greyed out?**
That is deliberate. Stage something first. In the panel, Komit offers to stage everything instead.

**Does it work in an untrusted workspace?**
Yes, with limits. Hosted and local API providers keep working from your user-level settings. Workspace settings and repo-local instruction files get ignored, and CLI providers are refused, because either would let a repository decide what runs on your machine. AI agents cannot reach Komit in that window either, and get the same limits as [in the terminal](https://github.com/ariefsn/vsce-komit/blob/main/CLI.md#repositories-you-do-not-know). Trust the folder to enable all of it.

**My agent says a commit needs my yes, and that there is nowhere to ask.**
Open the repository in the editor, with Komit installed and the folder trusted, and let it try again. Or run `komit` in a terminal yourself. After installing or updating Komit, reload windows that were already open.

**The panel says Komit was updated, or does not answer.**
Run **Developer: Reload Window**. A window keeps the old version until then. For anything else, the refresh button at the top right of the panel loads it again.

**Why is the agent's "Co-Authored-By" line missing from the commit?**
Trailers come only from `komit.signature`, so agents cannot add their own. Put the line there if you want it.

## License

[MIT](LICENSE)
