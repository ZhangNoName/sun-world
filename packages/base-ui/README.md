# @sun-world/base-ui

This package contains the official shadcn/ui **New York** components for
Tailwind v4. The package name is a stable workspace import path. Interactive
primitives use `radix-ui`. The upstream MIT license is in
[LICENSE.shadcn.md](./LICENSE.shadcn.md).

## Registry

The three `components.json` files use `style: "new-york"`. The named
`@new-york` registry resolves to
`https://ui.shadcn.com/r/styles/new-york-v4/{name}.json`.
For example, [Select](https://ui.shadcn.com/r/styles/new-york-v4/select.json)
and [Dialog](https://ui.shadcn.com/r/styles/new-york-v4/dialog.json) contain
the source in `files[0].content`.

To inspect a component before importing it, run from the repository root.

```bash
corepack pnpm -C packages/base-ui exec shadcn view @new-york/select
```

Keep one component per `src/components/<name>/<name>.tsx` with an `index.ts`
export. Resolve the registry's `cn`, component and hook imports to local
relative paths and run repository Prettier. Keep upstream class lists intact.
The local Dialog forwards `overlayClassName` to its overlay and translates
the close button's screen reader text. Keep those two integrations on updates.
When adding a component, update the public exports, source aliases and build
entries together.

## Consumers

```tsx
import { Card, CardContent } from '@sun-world/base-ui/card'
import { SwButton } from '@sun-world/ui/sw-button'
import { SwSelect } from '@sun-world/ui/sw-select'
```

Sun World behavior and product compositions live in `@sun-world/ui`. Keep
the dependency one-way. Use the shared stylesheet from that package for
Tailwind utilities and the site theme.
