# Let people join from anywhere

A board on your computer can be reached from the same network. For an online workshop you open it to the outside for a while. For a course that lasts for weeks you put it on a server of your own.

![Three ways to run a board: in the same network, through a temporary link, on a server](../../public/guide/pictures/anywhere.webp)

## Say this to your agent

For one online workshop:

```text
Start my board so that people outside my network can join, and give me the link for my group.
```

For a board that is online all the time:

```text
Put Boardwalk on a server for me, with my courses. I have a server from [Hetzner] and the web address [board.my-company.com]. Explain every step before you do it, and ask me for everything you need.
```

## What happens

- **For one workshop:** the agent opens a connection through the service Cloudflare. The link works until you stop the board. The next time you get a new link.
- **On a server:** the board has a fixed address and is available day and night, also when your computer is off.

## Good to know

- With the temporary link, your board is still on your computer. It has to stay on during the workshop.
- The temporary link is made for a single workshop. Cloudflare offers it [for testing and without an uptime guarantee](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/), so it can stop at any time. Then you start the board again and send your group the new link.
- While the temporary link works, the board on your computer can be reached from the internet, and everything on it passes through Cloudflare. Stop the board after the workshop.
- A server costs a few euros a month. You rent it from a hosting provider, and the address is a domain that you own.
- Set up a backup before the first course on a server. The agent finds the steps in the project.
- Is personal data on your board? Then ask the person who looks after data protection in your organisation before you use either way.

## You can also say

- “Test whether the link works from outside.”
- “The workshop is over. Stop my board.”
- “Set up a daily backup of my board.”
- “Move my new course to my server.”
