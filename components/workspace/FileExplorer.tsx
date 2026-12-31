"use client";

import {
  ChevronDown,
  ChevronRight,
  File,
  FileCode2,
  FileJson,
  FileText,
  Folder,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  Package,
} from "lucide-react";
import {
  useCallback,
  useMemo,
  useState,
} from "react";

import type { ProjectFile } from "@/lib/project/project-schema";
import { handleMenuKeyDown } from "@/hooks/useMenuKeyboard";

type FileType =
  | "folder"
  | "tsx"
  | "ts"
  | "js"
  | "json"
  | "css"
  | "html"
  | "image"
  | "markdown"
  | "text";

interface TreeItem {
  name: string;
  path: string;
  type: FileType;
  children?: TreeItem[];
}

interface FileExplorerProps {
  files: ProjectFile[];
  projectName?: string;
  onFileSelect?: (filePath: string) => void;
  selectedFile?: string;
}

const IMAGE_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "webp",
  "gif",
  "ico",
  "svg",
  "avif",
]);

const FILE_TYPE_BY_EXTENSION: Record<string, FileType> = {
  tsx: "tsx",
  ts: "ts",
  jsx: "js",
  js: "js",
  mjs: "js",
  cjs: "js",
  json: "json",
  css: "css",
  scss: "css",
  html: "html",
  htm: "html",
  md: "markdown",
  mdx: "markdown",
  txt: "text",
  env: "text",
  yml: "text",
  yaml: "text",
  py: "text",
  sql: "text",
};

function normalizePath(path: string): string {
  return path
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .replace(/\/+/g, "/")
    .replace(/\/+$/, "");
}

function getFileType(filePath: string): FileType {
  const normalizedPath = normalizePath(filePath);
  const fileName = normalizedPath.split("/").pop() ?? "";

  const extension = fileName.includes(".")
    ? fileName.split(".").pop()?.toLowerCase() ?? ""
    : "";

  if (IMAGE_EXTENSIONS.has(extension)) {
    return "image";
  }

  return FILE_TYPE_BY_EXTENSION[extension] ?? "text";
}

function sortTreeItems(items: TreeItem[]): TreeItem[] {
  return [...items]
    .map((item) => ({
      ...item,
      children: item.children
        ? sortTreeItems(item.children)
        : undefined,
    }))
    .sort((a, b) => {
      const aIsFolder = a.type === "folder";
      const bIsFolder = b.type === "folder";

      if (aIsFolder !== bIsFolder) {
        return aIsFolder ? -1 : 1;
      }

      return a.name.localeCompare(b.name, undefined, {
        numeric: true,
        sensitivity: "base",
      });
    });
}

function buildFileTree(files: ProjectFile[]): TreeItem[] {
  const root: TreeItem[] = [];

  for (const file of files) {
    const normalizedPath = normalizePath(file.path);

    if (!normalizedPath) {
      continue;
    }

    const parts = normalizedPath.split("/");
    let currentLevel = root;
    let currentPath = "";

    parts.forEach((part, index) => {
      currentPath = currentPath
        ? `${currentPath}/${part}`
        : part;

      const isFile = index === parts.length - 1;

      let item = currentLevel.find(
        (candidate) => candidate.name === part
      );

      if (!item) {
        item = {
          name: part,
          path: currentPath,
          type: isFile
            ? getFileType(normalizedPath)
            : "folder",
          children: isFile ? undefined : [],
        };

        currentLevel.push(item);
      }

      if (!isFile) {
        item.type = "folder";
        item.children ??= [];
        currentLevel = item.children;
      }
    });
  }

  return sortTreeItems(root);
}

function FileIcon({
  type,
  isOpen = false,
}: {
  type: FileType;
  isOpen?: boolean;
}) {
  const baseClass = "h-4 w-4 shrink-0";

  const iconProps = {
    strokeWidth: 1.7,
    "aria-hidden": true as const,
  };

  switch (type) {
    case "folder":
      return isOpen ? (
        <FolderOpen
          {...iconProps}
          className={`${baseClass} text-gold`}
        />
      ) : (
        <Folder
          {...iconProps}
          className={`${baseClass} text-gold`}
        />
      );

    case "tsx":
    case "ts":
    case "js":
      return (
        <FileCode2
          {...iconProps}
          className={`${baseClass} text-sky-400/80`}
        />
      );

    case "json":
      return (
        <FileJson
          {...iconProps}
          className={`${baseClass} text-amber-400/80`}
        />
      );

    case "css":
      return (
        <Globe
          {...iconProps}
          className={`${baseClass} text-purple-400/80`}
        />
      );

    case "image":
      return (
        <ImageIcon
          {...iconProps}
          className={`${baseClass} text-emerald-400/80`}
        />
      );

    case "markdown":
      return (
        <FileText
          {...iconProps}
          className={`${baseClass} text-blue-300/80`}
        />
      );

    case "html":
      return (
        <Globe
          {...iconProps}
          className={`${baseClass} text-orange-400/80`}
        />
      );

    default:
      return (
        <File
          {...iconProps}
          className={`${baseClass} text-zinc-400`}
        />
      );
  }
}

interface FileTreeItemProps {
  item: TreeItem;
  depth?: number;
  selectedFile: string;
  onFileSelect?: (filePath: string) => void;
  expandedPaths: Set<string>;
  onToggleFolder: (path: string) => void;
}

function FileTreeItem({
  item,
  depth = 0,
  selectedFile,
  onFileSelect,
  expandedPaths,
  onToggleFolder,
}: FileTreeItemProps) {
  const isFolder = item.type === "folder";
  const isOpen = isFolder && expandedPaths.has(item.path);
  const isSelected = !isFolder && selectedFile === item.path;

  const handleClick = () => {
    if (isFolder) {
      onToggleFolder(item.path);
      return;
    }

    onFileSelect?.(item.path);
  };

  return (
    <div>
      <button
        type="button"
        role="treeitem"
        onClick={handleClick}
        aria-expanded={isFolder ? isOpen : undefined}
        aria-selected={isSelected}
        aria-level={depth + 1}
        title={item.path}
        className={`
          group
          flex
          min-h-11
          w-full
          items-center
          gap-1.5
          rounded-lg
          py-1.5
          pr-2
          text-left
          transition-colors
          focus-visible:outline-none
          focus-visible:ring-2
          focus-visible:ring-inset
          focus-visible:ring-gold/70
          ${
            isSelected
              ? "bg-gold/10 text-zinc-100"
              : "text-zinc-400 hover:bg-fill-strong hover:text-zinc-300"
          }
        `}
        style={{
          paddingLeft: `${8 + depth * 14}px`,
        }}
      >
        {isFolder ? (
          isOpen ? (
            <ChevronDown
              className="h-4 w-4 shrink-0 text-zinc-400"
              strokeWidth={1.8}
              aria-hidden="true"
            />
          ) : (
            <ChevronRight
              className="h-4 w-4 shrink-0 text-zinc-400"
              strokeWidth={1.8}
              aria-hidden="true"
            />
          )
        ) : (
          <span className="w-3 shrink-0" aria-hidden="true" />
        )}

        <FileIcon
          type={item.type}
          isOpen={isOpen}
        />

        <span className="min-w-0 flex-1 truncate text-xs font-medium">
          {item.name}
        </span>

        {isSelected && (
          <span
            className="ml-auto h-1 w-1 shrink-0 rounded-full bg-gold"
            aria-hidden="true"
          />
        )}
      </button>

      {isFolder && isOpen && item.children?.length ? (
        <div role="group">
          {item.children.map((child) => (
            <FileTreeItem
              key={child.path}
              item={child}
              depth={depth + 1}
              selectedFile={selectedFile}
              onFileSelect={onFileSelect}
              expandedPaths={expandedPaths}
              onToggleFolder={onToggleFolder}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

export default function FileExplorer({
  files,
  projectName = "Generated Project",
  onFileSelect,
  selectedFile,
}: FileExplorerProps) {
  const fileTree = useMemo(
    () => buildFileTree(files),
    [files]
  );

  const normalizedSelectedFile = useMemo(
    () => (selectedFile ? normalizePath(selectedFile) : ""),
    [selectedFile]
  );

  /*
   * Folders are expanded by default at the top level.
   * The selected file's parent folders are also opened automatically.
   */
  const defaultExpandedPaths = useMemo(() => {
    const result = new Set<string>();

    function collectTopLevelFolders(items: TreeItem[]) {
      for (const item of items) {
        if (item.type === "folder") {
          result.add(item.path);
        }
      }
    }

    collectTopLevelFolders(fileTree);

    if (normalizedSelectedFile) {
      const parts = normalizedSelectedFile.split("/");

      for (let index = 1; index < parts.length; index++) {
        result.add(parts.slice(0, index).join("/"));
      }
    }

    return result;
  }, [fileTree, normalizedSelectedFile]);

  const [manuallyExpanded, setManuallyExpanded] =
    useState<Set<string>>(() => new Set());

  const [manuallyCollapsed, setManuallyCollapsed] =
    useState<Set<string>>(() => new Set());

  const expandedPaths = useMemo(() => {
    const result = new Set(defaultExpandedPaths);

    for (const path of manuallyExpanded) {
      result.add(path);
    }

    for (const path of manuallyCollapsed) {
      result.delete(path);
    }

    return result;
  }, [
    defaultExpandedPaths,
    manuallyExpanded,
    manuallyCollapsed,
  ]);

  const handleToggleFolder = useCallback(
    (path: string) => {
      const currentlyOpen = expandedPaths.has(path);

      if (currentlyOpen) {
        setManuallyExpanded((previous) => {
          const next = new Set(previous);
          next.delete(path);
          return next;
        });

        setManuallyCollapsed((previous) => {
          const next = new Set(previous);
          next.add(path);
          return next;
        });

        return;
      }

      setManuallyCollapsed((previous) => {
        const next = new Set(previous);
        next.delete(path);
        return next;
      });

      setManuallyExpanded((previous) => {
        const next = new Set(previous);
        next.add(path);
        return next;
      });
    },
    [expandedPaths]
  );

  const folderCount = useMemo(() => {
    let count = 0;

    function countFolders(items: TreeItem[]) {
      for (const item of items) {
        if (item.type !== "folder") {
          continue;
        }

        count += 1;

        if (item.children) {
          countFolders(item.children);
        }
      }
    }

    countFolders(fileTree);

    return count;
  }, [fileTree]);

  const fileCount = useMemo(() => {
    const uniquePaths = new Set(
      files
        .map((file) => normalizePath(file.path))
        .filter(Boolean)
    );

    return uniquePaths.size;
  }, [files]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-chat-canvas">
      {/* Project header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line-soft px-3 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <Package
            className="h-4 w-4 shrink-0 text-gold/70"
            strokeWidth={1.8}
            aria-hidden="true"
          />

          <span className="text-xs font-semibold uppercase tracking-[0.12em] text-zinc-400">
            Project files
          </span>
        </div>

        <span className="max-w-[110px] truncate text-xs text-zinc-400">
          {projectName}
        </span>
      </div>

      {/* File tree */}
      <div
        className="
          min-h-0
          flex-1
          overflow-y-auto
          px-1.5
          py-2
          scrollbar-thin
          scrollbar-track-transparent
          scrollbar-thumb-zinc-800
        "
        role="tree"
        aria-label={`${projectName} files`}
        onKeyDown={(event) => {
          if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
            const el = document.activeElement as HTMLElement | null;
            const expanded = el?.getAttribute("aria-expanded");
            if (el && expanded !== null) {
              const wantOpen = event.key === "ArrowRight";
              if ((expanded === "true") !== wantOpen) {
                event.preventDefault();
                el.click();
              }
            }
            return;
          }
          handleMenuKeyDown(event);
        }}
      >
        {fileTree.length === 0 ? (
          <div className="flex h-full min-h-[160px] flex-col items-center justify-center px-4 text-center">
            <Folder
              className="h-7 w-7 text-zinc-400"
              strokeWidth={1.8}
              aria-hidden="true"
            />

            <p className="mt-3 text-xs font-medium text-zinc-400">
              No project files
            </p>

            <p className="mt-1 text-xs leading-5 text-zinc-400">
              Generated files will appear here.
            </p>
          </div>
        ) : (
          <div role="group">
            {fileTree.map((item) => (
              <FileTreeItem
                key={item.path}
                item={item}
                selectedFile={normalizedSelectedFile}
                onFileSelect={onFileSelect}
                expandedPaths={expandedPaths}
                onToggleFolder={handleToggleFolder}
              />
            ))}
          </div>
        )}
      </div>

      {/* Bottom status */}
      <div className="shrink-0 border-t border-line-soft px-3 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-zinc-400">
            {fileCount} {fileCount === 1 ? "file" : "files"}
            <span className="mx-1.5 text-zinc-800">·</span>
            {folderCount}{" "}
            {folderCount === 1 ? "folder" : "folders"}
          </span>

          <span className="flex items-center gap-1.5 text-xs text-zinc-400">
            <span
              className="h-1.5 w-1.5 rounded-full bg-emerald-400/70"
              aria-hidden="true"
            />
            Local files
          </span>
        </div>
      </div>
    </div>
  );
}