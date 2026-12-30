import { type LucideIcon, ScanLine, Settings2 } from "lucide-react";
import type { ReactNode } from "react";
import { useText } from "./language.js";
import { Button } from "./ui.js";

type NavigationProps<Id extends string> = {
	navigationLabel: string;
	items: readonly {
		id: Id;
		label: string;
		icon: LucideIcon;
		accessibleLabel?: string;
	}[];
	current: Id;
	navigate: (id: Id) => void;
};

function Navigation<Id extends string>({
	navigationLabel,
	items,
	current,
	navigate,
	className,
}: NavigationProps<Id> & { className: string }) {
	return (
		<nav className={`actions ${className}`} aria-label={navigationLabel}>
			{items.map(({ id, label, icon, accessibleLabel }) => (
				<Button
					key={id}
					icon={icon}
					variant="ghost"
					aria-label={accessibleLabel}
					aria-current={id === current ? "page" : undefined}
					onClick={() => navigate(id)}
				>
					{label}
				</Button>
			))}
		</nav>
	);
}

export function AppShell<Id extends string>({
	settings,
	children,
	...navigation
}: NavigationProps<Id> & { settings: ReactNode; children: ReactNode }) {
	const t = useText();
	return (
		<main>
			<header className="app-header">
				<h1>
					<ScanLine aria-hidden="true" /> scanservts
				</h1>
				<Navigation {...navigation} className="workbench-navigation" />
				<div className="header-settings">
					<Button
						icon={Settings2}
						variant="ghost"
						popoverTarget="app-settings"
						aria-label={t("Settings")}
					>
						<span className="settings-label">{t("Settings")}</span>
					</Button>
					<section
						id="app-settings"
						className="settings-menu"
						popover="auto"
						aria-label={t("Settings")}
					>
						{settings}
					</section>
				</div>
			</header>
			{children}
		</main>
	);
}

export function SectionShell<Id extends string>({
	title,
	label = title,
	className,
	hidden,
	children,
	...navigation
}: NavigationProps<Id> & {
	title: string;
	label?: string;
	className: string;
	hidden?: boolean;
	children: ReactNode;
}) {
	return (
		<section className={className} aria-label={label} hidden={hidden}>
			<header className="section-heading">
				<h2>{title}</h2>
				<Navigation {...navigation} className="section-navigation" />
			</header>
			{children}
		</section>
	);
}
