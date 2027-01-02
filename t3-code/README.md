# time-left for T3 Code

![The bar, with four chats: one working, one waiting for an OK, one stopped and one done](example.png)

The [time-left](../README.md) contractor, for Claude chats in T3 Code on Windows. T3 Code has no place for add-ons to draw, so this is a small floating bar that shows only while T3 Code is the window in front.

- **Time left** for each chat Claude is working in, from the steps it keeps. It is a guess, so it comes with a range. Without steps, it guesses from how long past chats took.
- **Who needs you**: a chat waiting for your OK turns orange.
- **Buttons** that message the chat: TL;DR, Test it, You sure about that?, and Keep going or Fix it when they fit. If Claude is busy, your message goes next.
- **Your 5-hour limit**, as T3 Code reports it.

Click a chat to get its buttons. Drag the top to move the bar; the – makes it small. Right-click the top to add your own buttons or turn it off. `start-bar.cmd` turns it back on.

## Needs

Windows, T3 Code with its `t3` command-line tool, Claude Code and Node.js.

## Install

    claude plugin install time-left-t3 --marketplace mateoarosas/time-left

Chats that were already open need a new session before they show up.

## What it does on your PC

Small scripts run when Claude starts, uses a tool, asks for your OK or finishes. They save times, step counts, the folder name and which buttons fit to `.time-left-t3` in your user folder. They do not save your messages or Claude's answers. The bar asks T3 Code's own tool for chat titles, whether a chat is still running and your limit, and nothing else goes anywhere.

Claude gets one extra tool, a step list, and a short note asking it to use it. That costs a few tokens per chat.

Only Claude chats show up, not other models'.

## Not tested yet

The buttons were tested with a stand-in for the `t3` tool, not by messaging a real chat.

## Tests

    node --test "tests/*.test.mjs"
