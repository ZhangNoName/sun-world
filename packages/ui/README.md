# @sun-world/ui

Sun World protocol components and product-level compositions.

Official shadcn New York components live in `@sun-world/base-ui`. This package
depends on that package and adds the project-owned layer: `SwInput`, `SwSelect`,
toasts, loading surfaces, theme integration, and composed patterns.

## New York

The shared primitives come from the [official New York v4 registry](../base-ui/README.md).
Radix UI handles interaction. `styles/globals.css` imports shadcn utilities
and animations and maps the semantic colors and radius scale. The host
provides the site palette and dark mode. Component classes control rounding,
shadows and padding, including the inset on Select's viewport.

## Structure

```text
src/
  components/<name>/  # Sun World protocols and integrations
  compat/<name>/      # deprecated Sun* adapters only
  patterns/<name>/    # product-level compositions built from base-ui
  lib/                # cn() and shared utilities
  styles/             # Tailwind entry and semantic theme bridge
  theme/              # programmatic theme helpers
```

## Usage

Use the shared control that owns the interaction. For single or multiple
selection, use `SwSelect`.

```tsx
import { SwSelect } from '@sun-world/ui/sw-select'

<SwSelect
  label="Category"
  options={[{ value: 'tech', label: 'Tech' }]}
  value={category}
  onValueChange={setCategory}
/>
```

`SwSelect multiple` accepts and emits `string[]`. Use `size="sm"` for a
compact trigger. The options open below the trigger when space permits. The
popup can flip above near the viewport edge. `SwNativeSelect` and
`NativeSelectField` are compatibility exports.

Pass `showOverflowTooltip` to `SwSelect` to keep option labels and the
selected value on one line. Hover or focus reveals the full text in a
New York Tooltip only when it overflows. Single and multiple selection
share this behavior. Leave it unset to keep the default layout.

Use `SwTooltip` from `@sun-world/ui/sw-tooltip` for short hints on hover and
keyboard focus. Give icon-only controls their own accessible name.

Use `SwCollapsible` from `@sun-world/ui/sw-collapsible` to reveal optional
inline content. The `trigger` supplies the button label and `children` supplies
the expandable panel.

`Sun*` exports are deprecated compatibility adapters. New application code must
not import them. The base primitives are intentionally not re-exported from
this package, so an import path now identifies the owning layer.

## Component boundary

Use Radix `asChild` for trigger composition. The wrappers preserve
Sun World callbacks, labels, validation messages and dialog return focus.
Single `SwSelect` fields use New York Select with a popper anchored to the
trigger. The wrapper encodes an explicit empty option because Radix reserves
the empty string for clearing. Multiple selection composes the New York
Button and Dropdown Menu checkbox items, keeps the menu open when toggling
values and submits one form field per selection. The `surface="modal"`
marker is preserved on the portalled content.

## Themes

Tailwind utilities resolve through the standard shadcn variables (`background`,
`foreground`, `card`, `popover`, `primary`, `secondary`, `muted`, `accent`,
`destructive`, `border`, `input`, and `ring`). Sun World and Apple map their
tokens onto that surface, so design-family selection and light/dark/system mode
remain independent.

## Registry updates

Follow the [base package instructions](../base-ui/README.md) for registry
updates. Keep upstream source in the base package and product behavior here.

## Verification

```bash
node scripts/check-ui-native-shadcn.mjs
node scripts/check-web-ui-library.mjs
corepack pnpm test:ui
corepack pnpm check:web
corepack pnpm build
```
