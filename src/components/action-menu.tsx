"use client";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { MoreHorizontal, ChevronDown, type LucideIcon } from "lucide-react";

type Action = {
  label: string;
  icon: LucideIcon;
  run: () => void;
  destructive?: boolean;
};
export function ActionMenu({
  label,
  caption,
  align = "end",
  disabled,
  actions,
}: {
  label: string;
  caption?: string;
  align?: "start" | "end";
  disabled?: boolean;
  actions: Action[];
}) {
  return (
    <Dropdown.Root modal={false}>
      <Dropdown.Trigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-label={label}
          className={caption ? "secondary" : "secondary action-trigger"}
        >
          {caption}
          {caption ? <ChevronDown size={16} /> : <MoreHorizontal size={18} />}
        </button>
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <Dropdown.Content
          className="action-menu"
          align={align}
          sideOffset={5}
          collisionPadding={8}
          onCloseAutoFocus={(event) => {
            if (document.querySelector("dialog[open]")) event.preventDefault();
          }}
        >
          {actions.map(({ label: name, icon: Icon, run, destructive }) => (
            <div key={name}>
              {destructive && <Dropdown.Separator className="menu-divider" />}
              <Dropdown.Item
                className="action-option"
                data-destructive={destructive || undefined}
                onSelect={run}
              >
                <Icon size={16} aria-hidden />
                {name}
              </Dropdown.Item>
            </div>
          ))}
        </Dropdown.Content>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}
