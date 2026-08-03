interface SystemMessageProps {
  content: string;
}

export function SystemMessage({ content }: SystemMessageProps) {
  return (
    <div className="flex justify-center my-2 px-4">
      <div className="inline-flex items-center px-3 py-1 rounded-full bg-muted/70 border text-xs text-muted-foreground max-w-xs text-center">
        {content}
      </div>
    </div>
  );
}
