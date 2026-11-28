# TokenPilot panel for Claude Code

A side panel in Claude Code that shows your AI spend from a local
[TokenPilot](https://github.com/balazsarva-dev/token_pilot) install:

- costs for the last 30 days, the change against the 30 days before, and a daily trend line
- your top 4 models and top 4 projects, each with a coloured share bar
- savings from the TokenPilot audit (shown only above ~$10/month)
- whether the database and the API are running, and how fresh the data is

It refreshes every minute and only talks to `http://localhost:5001`. No keys and no data leave your machine.

## Requirements

- [TokenPilot](https://github.com/balazsarva-dev/token_pilot) at commit `f78104d` or later (it needs the `/api/spend/daily` endpoint)
- TokenPilot running locally with your data in the `local` tenant:

```bash
make db-up && make migrate && make seed
make sync            # or: make import FILES="..."
make run             # API on http://localhost:5001
```

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install tokenpilot --marketplace balazsarva-dev/tokenpilot-panel
```

Answer `y` to add the marketplace, then pick a scope (user scope loads it in every session).

From a shell:

```bash
claude plugin install tokenpilot --marketplace balazsarva-dev/tokenpilot-panel
```

In the desktop app, where `/plugin` does not run: click + next to the prompt box, then Plugins,
Add marketplace with `balazsarva-dev/tokenpilot-panel`, then Add plugin.

## Use

Type `/tokenpilot` to open the panel. In the fullscreen layout it docks beside the conversation;
on the main screen it sits above the prompt.

The API address, tenant, period and savings threshold are constants at the top of
`hooks/register.tsx`.

## Development

```bash
claude plugin validate .
claude plugin test .
```

## License
MIT, see [`LICENSE`](LICENSE).
