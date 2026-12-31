# time-left

Claude, but it's your contractor. It quotes you a time, runs late, blames the wall, and hands you a receipt. The real numbers sit right under the jokes.

> **Should be about 5 min, boss.**
> Step 2 of 4 · 1m 0s elapsed · ~3 min left (likely 1–7)

> **All done. Let's not talk about the time.**
> Quoted about 5 min · took 14m 3s

- Ticks every second and is worked out again each time Claude finishes a step.
- Learns your usual pace after three finished tasks.
- Tells you when Claude is standing around waiting for you, and leaves that time out of the count.
- **When you're done** buttons line up what comes next: *Run the tests*, *What changed?* and *You sure about that?* Pick as many as you like. They go as one message once Claude has finished; press one again to take it back. Between tasks, pick and press **Send**, or leave them for the end of the next task.
- Sends a notification when a task of a minute or more finishes or stops partway, or runs far past its quote. It's meant for when you've stepped away, so you may not see it if you're watching.
- On a Claude subscription, warns you when your 5-hour usage limit is 90% used, or when this task may not finish before it runs out.
- `/time-left jokes` and `/time-left alerts` switch either one on or off.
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

### The notice you'll see

The installer says a hook "may approve or rewrite every tool call" and that it couldn't check what the hook does. It means Claude Code couldn't check this add-on automatically, not that it found a problem. The only tool call time-left looks at is Claude's task-list update, and it never approves, blocks or changes one. It sends Claude a message only when you press one of its buttons. You can check that in [`hooks/register.tsx`](hooks/register.tsx).

## Where it works

The estimate comes from the task list Claude keeps in the **Code tab of the Claude desktop app**. A plain terminal session has no such list, so there it shows elapsed time but no quote, time left or receipt. The jokes, buttons and alerts still work. Quick answers with no task list get no quote either.

Built and tested on Claude Code 2.1.358.

## How good are the guesses?

They are rough. Replaying 51 past tasks from one person's sessions, the typical guess was off by about 2x, and the "likely" range held the real time about half the time. The method was tuned on those same tasks, so expect your results to differ.

The estimate mixes your usual time per step with the pace of the current task. Every step counts the same, so one very slow step can throw it off. The limit warning compares the time left with how fast your usage has gone up since the task began, so it is just as rough. The jokes are only jokes: "found something behind the wall" means it is running late, not that Claude found a problem.

## What it does behind the scenes

- Adds a short note to Claude's instructions, asking it to tick off each step as soon as it is done.
- Reads your 5-hour usage, and whether Claude is working or waiting on you. Neither is saved.
- Saves the average step time of your last 50 tasks, where you put the line, and your jokes and alerts settings, on your computer.
- Sends nothing anywhere, apart from the button messages, which go to Claude in your session.

## License

MIT. This is an independent project, not made or endorsed by Anthropic.
