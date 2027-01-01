# SpacetimeDB study notes

Two players assign the same worker at the same time. Where should the game decide which order stands, and when should each player see the result?

This repository collects reading material for questions like that. The [study directory](study/) is a snapshot of Clockwork Labs’ documentation, with its [original license](study/LICENSE.txt). There’s no application to install here.

## Reading path

1. [Server modules](study/docs/modules/index.md) — how a reducer can check and change the assignment in one transaction.
2. [Subscriptions](study/docs/subscriptions/index.md) — how each client asks for the rows it needs.
3. [Subscription semantics](study/docs/subscriptions/semantics.md) — what the client cache contains when a change arrives.

For a game built around persistent state, see [how Warpkeep restores a settlement](https://github.com/0xAell/Warpkeep-Live#returning-to-the-same-keep). For current API details, use the [upstream documentation](https://spacetimedb.com/docs/).
