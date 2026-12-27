import { ExternalLink } from "./ExternalLink";

export const ForkNotice = () => (
  <p className="text-sm pt-3 pb-1">
    Unofficial fork of{" "}
    <ExternalLink href="https://github.com/zmkfirmware/zmk-studio">
      ZMK Studio
    </ExternalLink>
    . Source:{" "}
    <ExternalLink href="https://github.com/xonha/zmk-studio">
      xonha/zmk-studio
    </ExternalLink>
  </p>
);
