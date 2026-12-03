import MobileActionMenu from "./MobileActionMenu";
import { Button } from "./ui/button";

interface NotebookTrainingMenuProps {
  href: string;
  size?: "sm" | "lg";
}

export default function NotebookTrainingMenu({ href, size = "sm" }: NotebookTrainingMenuProps) {
  return (
    <MobileActionMenu
      triggerLabel="Training ▾"
      triggerIcon={false}
      triggerVariant="default"
      triggerSize={size}
      className={size === "lg" ? "w-full" : "shrink-0"}
      triggerClassName="w-full"
    >
      {({ close }) => (
        <>
          {[
            ["both", "Both directions"],
            ["pl_to_en", "PL → EN"],
            ["en_to_pl", "EN → PL"],
          ].map(([direction, label]) => (
            <Button key={direction} asChild variant="ghost" size="sm" className="w-full justify-start">
              <a
                role="menuitem"
                href={`${href}${href.includes("?") ? "&" : "?"}direction=${direction}`}
                onClick={close}
              >
                {label}
              </a>
            </Button>
          ))}
        </>
      )}
    </MobileActionMenu>
  );
}
