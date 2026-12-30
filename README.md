# time-left

See which step Claude is on, how long it has been working, and roughly how long is left, right above the message box.

> Step 2 of 4 · 1m 0s elapsed · ~3 min left (likely 1–7)

- Ticks every second and is worked out again each time Claude finishes a step.
- Learns your usual pace after three finished tasks.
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

The installer says a hook "may approve or rewrite every tool call" and that it couldn't check what the hook does. It means Claude Code couldn't check this add-on automatically, not that it found a problem. time-left only listens to Claude's task-list updates, and never approves, blocks or changes anything Claude does. You can check that in [`hooks/register.tsx`](hooks/register.tsx).

## Where it works

The estimate comes from the task list Claude keeps in the **Code tab of the Claude desktop app**. A plain terminal session has no such list, so there it shows elapsed time only. Quick answers with no task list show elapsed time only too.

Built and tested on Claude Code 2.1.358.

## How good are the guesses?

They are rough. Replaying 51 past tasks from one person's sessions, the typical guess was off by about 2x, and the "likely" range held the real time about half the time. The method was tuned on those same tasks, so expect your results to differ.

The estimate mixes your usual time per step with the pace of the current task. Every step counts the same, so one very slow step can throw it off. Time spent waiting for your approval counts as well.

## What it does behind the scenes

- Adds a short note to Claude's instructions, asking it to tick off each step as soon as it is done.
- Saves the average step time of your last 50 tasks, and where you put the line, on your computer.
- Sends nothing anywhere.

## License

MIT. This is an independent project, not made or endorsed by Anthropic.
