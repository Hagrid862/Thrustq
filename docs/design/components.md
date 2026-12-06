# Components

> Issue: [#16 Build component library in Figma](https://github.com/Hagrid862/Thrustq/issues/16) · Figma: [Thrustq](https://www.figma.com/design/bCBodUacDyUvydVExG1ekZ/Thrustq), frame "Components" (`1:89`) on page "Shell prototype", and section 08 on page "Design system"
>
> **Figma is the visual source; this doc is the written spec.** Names and props match the Figma components exactly. Tokens: [tokens.md](tokens.md). Icons: [icons.md](icons.md).

## Existing (done)

| Component | Props (Figma) | Notes |
| --- | --- | --- |
| `icon/status/*` (6): backlog, todo, in-progress, in-review, done, canceled | — | 14 px, shape + `status/*` color |
| `icon/priority/*` (5): urgent, high, medium, low, none | — | 16 px, bars or the urgent square |
| `icon/*` (16) | — | Tabler outline paths, 16 px, 1.5 px stroke. Mapping in [icons.md](icons.md) |
| `avatar` | `Initials` (text) | 18 px, `avatar/text` on `avatar/*` |
| `chip/label` | `Label` (text) | Dot + name, `border/strong` edge, `type/small-medium` |
| `chip/more` | `Count` (text, "+1") | Overflow chip after 2 labels |
| `kbd` | `Key` (text) | Keycap: `type/micro`, `border/strong`, `radius/4` |
| `badge/count` | `Count` (text) | The "new" marker count |
| `sidebar/item` (component set, `2:1574`) | Variant `Selected` (`false` / `true`); `Label` (text), `Icon` (instance swap), `Badge` (bool), `Key` (bool) | 28 px. `Selected=true`: `surface/selected`, `text/primary` label, `accent/text` icon |
| `button/secondary` | `Label` (text), `Icon` (instance swap) | 28 px, radius 6 |
| `button/icon` | `Icon` (instance swap) | Ghost until hover |
| `list/group-header` | `Name` (text), `Count` (text), `Status` (instance swap) | 32 px, `surface/group-header`, radius 6, status icon + name + count + add |
| `list/issue-row` | `Priority`, `Status` (instance swap); `ID`, `Title`, `Date` (text); `Label 1`, `Label 2`, `More labels` (bool); **`Selected`, `Hover`, `Assignee` (bool; `Assignee` defaults to true)** | 36 px, radius 6, clipped. ID and date widths bound to `size/col-id` and `size/col-date`. Selected = `surface/selected` + 2 px `accent/focus` bar |

**Known limits**
- `Selected` and `Hover` are booleans (overlay layers), not a variant set, so both can be turned on at once by mistake. Don't.
- `Assignee` only shows or hides the avatar. The assignee's initials and color are overrides on the nested `avatar` instance, not row props.
- The annotated Shell C clone in Design system section 06 still uses the old selected-row override. It looks identical to `Selected=true`.

## States per component

Every interactive component needs these states, in both modes, before it's done. ✓ = required.

| Component | Default | Hover | Pressed | Focus | Disabled | Other |
| --- | --- | --- | --- | --- | --- | --- |
| Button (primary, secondary, icon, text) | ✓ | ✓ | ✓ | ✓ | ✓ | Loading not used for core actions |
| Input (text, search) | ✓ | ✓ | — | ✓ | ✓ | Error, filled |
| Issue row | ✓ | ✓ | — | ✓ (inset ring) | — | Selected, selected + hover |
| Sidebar item | ✓ | ✓ | ✓ | ✓ | — | Selected, with badge, with keycap |
| Chip (label, filter) | ✓ | ✓ (filter) | — | ✓ (filter) | — | Removable (filter) |
| Menu item, picker item, command menu item | ✓ | ✓ | ✓ | ✓ (= active item) | ✓ | Checked (labels), with shortcut |
| Segmented control | ✓ | ✓ | ✓ | ✓ | — | Active segment |
| Board card | ✓ | ✓ | — | ✓ | — | Selected, dragging, drop target |

## To build (for #16)

Proposed grouping into sub-issues. Notes come from the Design system page, section 08.

### 1. Inputs and pickers
| Component | Notes |
| --- | --- |
| Button: primary, text | `accent/button` + `accent/on-button`; 28 / 24 px |
| Input: text, search | 32 px, `surface/raised`, **`border/input`**, focus ring |
| Pickers: status, priority, assignee, labels | Type to filter; "Create label" in the label picker (needs a connection, ADR 0002) |
| Segmented control | List \| Board; promote the header frame to a component |
| Filter chip and filter bar | "Status: Todo" chips, "Clear filters" |

### 2. Menus and command menu
| Component | Notes |
| --- | --- |
| Menu / dropdown | Level 3 surface, items 32 px, `J` / `K` |
| Command menu (`⌘K`) | 640 wide, input 48, items 36, nested steps (Move to project) |

### 3. Feedback
| Component | Notes |
| --- | --- |
| Toast | 360 wide, calm copy; a rollback names the issue |
| Dialog and confirm | A destructive confirm repeats the verb ("Remove Ana") |
| Tooltip with shortcut | Action + keycap: "Create issue `C`" |
| Skeleton rows | Level 1 rows with the hover tone; no shimmer under reduced motion |

### 4. Board
| Component | Notes |
| --- | --- |
| Board card and column | Columns 300, plain lanes; cards level 2; drag and arrow keys; drag and drop-target states |

### 5. Issue view blocks
| Component | Notes |
| --- | --- |
| Issue view blocks | Title, properties column 280, description 760, comments, Activity |

### 6. Empty and error states
| Component | Notes |
| --- | --- |
| Empty state | One sentence + one action ("No issues yet. Create issue") |
| "Not found" page | Glossary copy; same for missing and no access |
| Sync indicator | Only "Offline, changes will sync" or "Syncing…"; renders nothing when synced (glossary) |

### Done since section 08 was written
- **Row "Selected" variant:** done as the `Selected` and `Hover` boolean props on `list/issue-row`.
- **Icon wrapper (web):** specified in [icons.md](icons.md) (one `Icon` component, `stroke = 1.5 × 24 / size`); built in code, not in Figma.
