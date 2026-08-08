interface SystemMessageProps {
  content: string;
}

export function SystemMessage({ content }: SystemMessageProps) {
  return (
    <div className="flex justify-center my-2 px-4">
      <div className="inline-flex items-center px-3.5 py-1 rounded-full bg-black/[0.08] text-[11px] text-neutral-700 max-w-xs text-center shadow-sm">
        {content}
      </div>
    </div>
  );
}
