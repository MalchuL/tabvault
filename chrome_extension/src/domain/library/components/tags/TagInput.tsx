import { useState } from "react";
import { Plus, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Props = {
  tags: string[];
  availableTags: string[];
  onChange: (tags: string[]) => void;
};

/** Edit a tab's tag draft without persisting it; reuse catalog spelling and prevent case-insensitive duplicates. @param {Props} props - Selected tags, catalog names, and draft change callback. @returns {React.ReactElement} Removable badges and searchable tag choices. */
export function TagInput({ tags, availableTags, onChange }: Props) {
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState(false);
  const name = query.trim();
  const existing = availableTags.find(
    tag => tag.toLowerCase() === name.toLowerCase()
  );
  const selected = (tag: string) =>
    tags.some(value => value.toLowerCase() === tag.toLowerCase());
  const suggestions = availableTags.filter(
    tag => !selected(tag) && tag.toLowerCase().includes(name.toLowerCase())
  );
  /** Append one unselected tag and clear the search draft. @param {string} tag - Trimmed new name or canonical catalog name. @returns {void} No return value. */
  const add = (tag: string) => {
    if (tag && !selected(tag)) onChange([...tags, tag]);
    setQuery("");
  };
  return (
    <div
      className="space-y-2"
      onFocus={() => setFocused(true)}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget))
          setFocused(false);
      }}
    >
      <div className="flex flex-wrap gap-1.5" aria-label="Selected tags">
        {tags.map(tag => (
          <Badge key={tag}>
            <span className="break-all">{tag}</span>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="size-6 shrink-0 rounded-sm"
              aria-label={`Remove tag ${tag}`}
              onClick={() => onChange(tags.filter(value => value !== tag))}
            >
              <X aria-hidden="true" />
            </Button>
          </Badge>
        ))}
      </div>
      <Input
        aria-label="Tags"
        placeholder="Search tags or add a new tag"
        value={query}
        onChange={event => setQuery(event.target.value)}
        onKeyDown={event => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            add(existing ?? name);
          }
        }}
      />
      {focused && (
        <div
          aria-label="Tag suggestions"
          className="max-h-40 overflow-y-auto rounded-md border bg-background p-1"
        >
          {suggestions.map(tag => (
            <Button
              key={tag}
              type="button"
              variant="ghost"
              className="h-auto w-full justify-start whitespace-normal break-all text-left"
              onClick={() => add(tag)}
            >
              {tag}
            </Button>
          ))}
          {name && !existing && !selected(name) && (
            <Button
              type="button"
              variant="ghost"
              className="h-auto w-full justify-start whitespace-normal break-all text-left"
              onClick={() => add(name)}
            >
              <Plus aria-hidden="true" /> Add new tag “{name}”
            </Button>
          )}
          {!suggestions.length && (!name || existing || selected(name)) && (
            <p className="px-3 py-2 text-sm text-muted-foreground">
              {name ? "Tag already added" : "Type a name to add a new tag"}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
