import * as RadixSwitch from "@radix-ui/react-switch";
import type { ComponentProps } from "react";

export type SwitchProps = ComponentProps<typeof RadixSwitch.Root> & {
  "aria-label": string;
};

export function Switch({ className, ...props }: SwitchProps) {
  return (
    <RadixSwitch.Root
      {...props}
      className={className ? `switch ${className}` : "switch"}
    >
      <RadixSwitch.Thumb className="switch-thumb" />
    </RadixSwitch.Root>
  );
}
