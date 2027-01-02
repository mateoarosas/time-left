# time-left

Claude, but it's your contractor. It quotes you a time, runs late, blames the wall, and hands you a receipt. The real numbers sit right under the jokes.

> **Should be about 5 min, boss.**
> Step 2 of 4 · 1m 0s elapsed · ~3 min left (likely 1–9)

> **All done. Let's not talk about the time.**
> Quoted about 5 min · took 14m 3s

- Ticks every second and is worked out again each time Claude finishes a step.
- Learns your usual pace after three finished tasks.
- Tells you when Claude is standing around waiting for you, sends a notification after about 10 seconds, and leaves that time out of the count.
- **When you're done** buttons line up what comes next, and change with what Claude just did. *TL;DR* is always there: what Claude did, whether it works, and what you still need to do. *Fix it* shows up after a failed test run, *Keep going* if it stopped partway, *Save our place* when you're close to a limit. Pick as many as you like. They go as one message once Claude has finished; press one again to take it back. If Claude stops partway, they wait for you to press **Send**. Between tasks, pick and press **Send**, or leave them for the end of the next task.
- **Make your own buttons:** `/time-left add Ship it: Commit this and write a short summary`. `/time-left remove Ship it` deletes it. Up to six, kept for every session.
- **Battery (Mac laptops):** while unplugged, shows how much charge went down during the task, and warns you at 15% or when it may not last. Everything running on your Mac counts, not just Claude.
- **Bars** for how full this chat's memory is, how much of your Mac's memory is in use, how much of your 5-hour limit is gone, and your battery. Each shows only when there is a reading, and turns to the warning color when it's nearly full (or the battery is low). It also tells you when the chat's memory is 80% full.
- Sends a notification when a task of a minute or more finishes or stops partway, or runs far past its quote. It's meant for when you've stepped away, so you may not see it if you're watching.
- On a Claude subscription, warns you when your 5-hour usage limit is 90% used, or when this task may not finish before it runs out.
- `/time-left jokes`, `/time-left alerts`, `/time-left battery` and `/time-left bars` switch each one on or off.
- Sits alongside other add-ons that use the same space.
- **Move to side** puts it in a side panel. `/time-left` switches between the two spots, and your choice is remembered.

## Install

In the Claude desktop app: click **+** next to the prompt box, then **Plugins**, then **Add marketplace** with `mateoarosas/time-left`, then **Add plugin**.

At the prompt of a Claude Code terminal session:

```
/plugin install time-left --marketplace mateoarosas/time-left
```

Answer `y` to add the marketplace, then pick the user scope to have it in every session.

From a shell:

```bash
claude plugin install time-left --marketplace mateoarosas/time-left
```

### Using T3 Code on Windows?

There is a separate version for it, a small floating bar: see [`t3-code`](t3-code/README.md).

### The notice you'll see

The installer says a hook "may approve or rewrite every tool call" and that it couldn't check what the hook does. It means Claude Code couldn't check this add-on automatically, not that it found a problem. time-left watches which tools Claude uses, so its buttons can fit what just happened, and it reads Claude's task-list updates. It never approves, blocks or changes a tool call. It sends Claude a message only when you press one of its buttons. You can check that in [`hooks/register.tsx`](hooks/register.tsx).

## Where it works

The estimate comes from the task list Claude keeps in the **Code tab of the Claude desktop app**. A plain terminal session has no such list, so there it shows elapsed time but no quote, time left or receipt. The jokes, most buttons, and the alerts for finished, waiting on you, 15% battery and 90% usage still work. Warnings that a task is running late, or may outlast your battery or limit, need the task list. Quick answers with no task list get no quote either.

Built and tested on Claude Code 2.1.358.

## How good are the guesses?

They are rough. Replaying 109 past tasks from one person's sessions, the first quote was typically off by about 1.8x, and guesses made along the way by about 2.3x. The "likely" range held the real time 58% of the time. Fifteen or so other formulas were tried on the same tasks, and none was clearly better. The range was picked using these same tasks, and tasks with a pause of over 15 minutes were left out, so expect yours to differ.

The estimate mixes your usual time per step with the pace of the current task. Every step counts the same, so one very slow step can throw it off. The limit warning compares the time left with how fast your usage has gone up since the task began, so it is just as rough. The jokes are only jokes: "found something behind the wall" means it is running late, not that Claude found a problem.

## What it does behind the scenes

- Adds a short note to Claude's instructions, asking it to tick off each step as soon as it is done.
- Reads your 5-hour usage, how full the chat is, which tools Claude uses, the text and output of its terminal commands (only to spot test runs and how they went), and whether Claude is working or waiting on you. None of it is saved.
- On a Mac, runs `pmset -g batt` about once a minute while Claude works, to read the battery. `/time-left battery` stops that.
- On a Mac, runs `sysctl -n kern.memorystatus_level` about every 10 seconds while Claude works, to read how much memory is free. Between tasks the Mac bar keeps its last reading. This is the system's own measure, so it can be several points off what Activity Monitor shows. `/time-left bars` stops that.
- Saves the average step time of your last 50 tasks, where you put the line, your own buttons, and your settings, on your computer.
- Sends nothing anywhere, apart from the button messages, which go to Claude in your session.

## License

MIT. This is an independent project, not made or endorsed by Anthropic.
