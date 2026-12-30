import { ChevronDown, Ellipsis, type LucideIcon, X } from "lucide-react";
import {
	type ComponentProps,
	type ReactNode,
	useEffect,
	useId,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { useText } from "./language.js";

const buttonVariants = {
	default: "ui-primary",
	danger: "ui-danger",
	outline: "ui-outline",
	ghost: "ui-ghost",
	scan: "ui-scan",
	export: "ui-export",
	clear: "ui-clear",
};

export function Button({
	icon: Icon,
	variant = "outline",
	className,
	children,
	...props
}: ComponentProps<"button"> & {
	icon: LucideIcon;
	variant?: keyof typeof buttonVariants;
}) {
	return (
		<button
			type="button"
			className={`ui-button inline-flex items-center justify-center gap-2 rounded-md text-sm font-medium disabled:opacity-50 ${buttonVariants[variant]} ${className ?? ""}`}
			{...props}
		>
			<Icon className="size-4 shrink-0" aria-hidden="true" />
			{children}
		</button>
	);
}

export function ConfirmButton({
	children,
	disabled,
	onConfirm,
	...props
}: Pick<
	ComponentProps<typeof Button>,
	"className" | "children" | "disabled" | "variant"
> & {
	onConfirm: () => void;
}) {
	const t = useText();
	const [armed, setArmed] = useState(false);

	return (
		<Button
			{...props}
			icon={X}
			disabled={disabled}
			onMouseDown={(event) => {
				if (armed) event.preventDefault();
			}}
			onBlur={() => setArmed(false)}
			onKeyDown={(event) => {
				if (event.repeat || (armed && event.key === "Escape")) {
					event.preventDefault();
					if (event.key === "Escape") setArmed(false);
				}
			}}
			onClick={(event) => {
				if (!armed) {
					event.currentTarget.focus();
					setArmed(true);
					return;
				}
				setArmed(false);
				onConfirm();
			}}
		>
			{armed && !disabled ? t("Confirm clearing") : children}
		</Button>
	);
}

export function Disclosure({
	title,
	icon: Icon,
	children,
	...props
}: Omit<ComponentProps<"details">, "title"> & {
	title: string;
	icon: LucideIcon;
}) {
	return (
		<details {...props}>
			<summary className="disclosure-title">
				<Icon className="size-4 shrink-0" aria-hidden="true" />
				{title}
				<ChevronDown
					className="disclosure-arrow size-4 shrink-0"
					aria-hidden="true"
				/>
			</summary>
			{children}
		</details>
	);
}

export function ActionMenu({
	label,
	children,
}: {
	label: string;
	children: (close: () => void) => ReactNode;
}) {
	const details = useRef<HTMLDetailsElement>(null);
	const trigger = useRef<HTMLElement>(null);

	function close() {
		if (details.current) details.current.open = false;
		trigger.current?.focus({ preventScroll: true });
	}

	useEffect(() => {
		const menu = details.current;
		if (!menu) return;
		function dismissOutside(event: PointerEvent) {
			if (menu?.open && !event.composedPath().includes(menu)) menu.open = false;
		}

		document.addEventListener("pointerdown", dismissOutside, true);
		return () =>
			document.removeEventListener("pointerdown", dismissOutside, true);
	}, []);

	return (
		<details
			className="document-options"
			ref={details}
			onBlur={(event) => {
				if (
					event.relatedTarget instanceof Node &&
					!event.currentTarget.contains(event.relatedTarget)
				)
					event.currentTarget.open = false;
			}}
			onKeyDown={(event) => {
				if (event.key !== "Escape" || !event.currentTarget.open) return;
				event.preventDefault();
				close();
			}}
		>
			<summary
				className="ui-button ui-ghost"
				ref={trigger}
				aria-label={label}
				title={label}
			>
				<Ellipsis aria-hidden="true" size={16} />
			</summary>
			<div className="page-menu">{children(close)}</div>
		</details>
	);
}

export function PanelDialog({
	title,
	close,
	children,
	className = "",
}: {
	title: string;
	close: () => void;
	children: ReactNode;
	className?: string;
}) {
	const t = useText();
	const id = useId();
	const dialog = useRef<HTMLDialogElement>(null);
	const heading = useRef<HTMLHeadingElement>(null);

	useLayoutEffect(() => {
		const element = dialog.current;
		if (!element) return;
		const trigger = document.activeElement;
		element.showModal();
		heading.current?.focus();
		return () => {
			element.close();
			if (trigger instanceof HTMLElement)
				trigger.focus({ preventScroll: true });
		};
	}, []);

	return (
		<dialog
			ref={dialog}
			className={`panel-dialog ${className}`}
			aria-labelledby={id}
			onCancel={(event) => {
				event.preventDefault();
				close();
			}}
		>
			<header className="dialog-heading">
				<h2 id={id} ref={heading} tabIndex={-1}>
					{title}
				</h2>
				<Button
					icon={X}
					variant="ghost"
					aria-label={t("Close")}
					onClick={close}
				/>
			</header>
			{children}
		</dialog>
	);
}
