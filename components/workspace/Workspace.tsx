"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import {
  Bot,
  CheckCircle2,
  Code2,
  Download,
  Eye,
  Folder,
  Redo2,
  Rocket,
  RotateCcw,
  Sparkles,
  Terminal,
  Undo2,
} from "lucide-react";

import {
  canRedo,
  canUndo,
  createHistory,
  pushHistory,
  redoHistory,
  undoHistory,
  type ProjectHistory,
} from "@/lib/agent/history";
import { downloadProjectZip } from "@/lib/project/export-zip";
import { getAuthHeaders } from "@/lib/api/auth-headers";
import { shouldUseOwnKey } from "@/lib/byok/client";
import { useAuth } from "@/components/auth/AuthProvider";
import { supabase } from "@/lib/supabase/client";
import {
  insertProject,
  updateProject,
} from "@/lib/supabase/cloud";
import ShareButton from "@/components/share/ShareButton";
import GitHubPushButton from "@/components/github/GitHubPushButton";
import {
  isGeneratedProject,
  type GeneratedProject,
} from "@/lib/project/project-schema";

import FileExplorer from "./FileExplorer";
import { Button } from "@/components/ui/button";

// CodePreview (1,039 lines, lucide + React only) is split out of the
// workspace initial chunk. ssr stays ON: this component renders the
// DEFAULT code-editor view, so ssr: false would delay the workspace's
// primary content behind a skeleton. The preview half sits behind a
// tab, but it shares this component with the default code view.
const CodePreview = dynamic(() => import("./CodePreview"), {
  loading: () => (
    <div className="h-full min-h-[60vh] animate-pulse rounded-card bg-fill" />
  ),
});

interface WorkspaceProps {
  projectName?: string;
}

const GENERATED_PROJECT_STORAGE_KEY = "anvix.generatedProject";
const AGENT_PROMPT_STORAGE_KEY = "anvix.agentPrompt";

type AgentStreamEvent =
  | { type: "agent_start" }
  | { type: "planning"; message: string }
  | {
      type: "tool_start";
      tool: string;
      path?: string;
    }
  | {
      type: "tool_complete";
      tool: string;
      path?: string;
    }
  | { type: "agent_message"; message: string }
  | { type: "agent_complete"; project: GeneratedProject }
  | { type: "error"; message: string };

type AgentActivity = {
  id: string;
  text: string;
  status: "active" | "complete" | "error";
};

function cloneProject(project: GeneratedProject) {
  return JSON.parse(JSON.stringify(project)) as GeneratedProject;
}

function readStoredProject(): GeneratedProject | null {
  if (typeof window === "undefined") {
    return null;
  }

  const rawProject =
    window.localStorage.getItem(GENERATED_PROJECT_STORAGE_KEY) ??
    window.sessionStorage.getItem(GENERATED_PROJECT_STORAGE_KEY);

  if (!rawProject) {
    return null;
  }

  try {
    const parsed = JSON.parse(rawProject) as unknown;
    const normalizedProject = isGeneratedProject(parsed)
      ? {
          name: parsed.name.trim(),
          framework: "nextjs" as const,
          files: parsed.files.map((file) => ({
            path: file.path.trim(),
            content: file.content,
            language: file.language.trim(),
          })),
        }
      : null;

    if (!normalizedProject || normalizedProject.files.length === 0) {
      return null;
    }

    return normalizedProject;
  } catch {
    return null;
  }
}

function readStoredCloudId(): string | null {
  if (typeof window === "undefined") return null;
  const raw =
    window.localStorage.getItem(GENERATED_PROJECT_STORAGE_KEY) ??
    window.sessionStorage.getItem(GENERATED_PROJECT_STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return typeof parsed.id === "string" && parsed.id.trim()
      ? parsed.id
      : null;
  } catch {
    return null;
  }
}

function getFirstFilePath(files: GeneratedProject["files"]) {
  return files.find((file) => file.path.trim().length > 0)?.path ?? null;
}

export default function Workspace({
  projectName = "Untitled Project",
}: WorkspaceProps) {
  const router = useRouter();
  const { user } = useAuth();
  const [project, setProject] = useState<GeneratedProject | null>(null);
  const [cloudProjectId, setCloudProjectId] = useState<string | null>(null);
  const [savedProject, setSavedProject] = useState<GeneratedProject | null>(null);
  const [history, setHistory] = useState<ProjectHistory>(() =>
    createHistory()
  );
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);
  const [activeView, setActiveView] = useState<"code" | "preview">("code");
  const [mobileFilesOpen, setMobileFilesOpen] = useState(false);

  const [aiPrompt, setAiPrompt] = useState("");
  const [agentActivities, setAgentActivities] = useState<AgentActivity[]>([]);
  const [isAgentStreaming, setIsAgentStreaming] = useState(false);
  const [initialAgentPrompt, setInitialAgentPrompt] = useState("");
  const agentAbortControllerRef = useRef<AbortController | null>(null);
  const agentStreamingRef = useRef(false);
  const activityIdBaseRef = useRef<string | null>(null);
  const activityCounterRef = useRef(0);

  function nextActivityId(): string {
    if (!activityIdBaseRef.current) {
      activityIdBaseRef.current = `${Date.now()}-${Math.random()
        .toString(36)
        .slice(2)}`;
    }
    activityCounterRef.current += 1;
    return `${activityIdBaseRef.current}-${activityCounterRef.current}`;
  }

  useEffect(() => {
    const storedProject = readStoredProject();
    const storedPrompt = (
      window.localStorage.getItem(AGENT_PROMPT_STORAGE_KEY) ??
      window.sessionStorage.getItem(AGENT_PROMPT_STORAGE_KEY)
    )?.trim() ?? "";
    window.localStorage.removeItem(AGENT_PROMPT_STORAGE_KEY);
    window.sessionStorage.removeItem(AGENT_PROMPT_STORAGE_KEY);

    if (!storedProject || storedProject.files.length === 0) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- browser storage is an external system that only exists after mount; lazy init would break hydration
      setProject(null);
      setSavedProject(null);
      setSelectedFilePath(null);
      return;
    }

    const nextProject = cloneProject(storedProject);
    setProject(nextProject);
    setSavedProject(cloneProject(nextProject));
    setSelectedFilePath(getFirstFilePath(nextProject.files));
    setInitialAgentPrompt(storedPrompt);
    setCloudProjectId(readStoredCloudId());
  }, []);

  // Stable callbacks: the agent-prompt effect depends on streamAgent,
  // so these must not change identity every render.
  const addAgentActivity = useCallback(
    (text: string, status: AgentActivity["status"]) => {
      const id = nextActivityId();
      setAgentActivities((current) => [...current, { id, text, status }]);
    },
    []
  );

  function getToolStartMessage(tool: string, filePath?: string) {
    const pathLabel = filePath ? ` ${filePath}` : "";

    switch (tool) {
      case "write_file":
        return `Creating${pathLabel}`;
      case "edit_file":
        return `Editing${pathLabel}`;
      case "read_file":
        return `Reading${pathLabel}`;
      case "list_files":
        return "Inspecting project files";
      case "delete_file":
        return `Deleting${pathLabel}`;
      default:
        return `Running ${tool}`;
    }
  }

  function getToolCompleteMessage(tool: string, filePath?: string) {
    const pathLabel = filePath ? ` ${filePath}` : "";

    switch (tool) {
      case "write_file":
        return `File created${pathLabel}`;
      case "edit_file":
        return `File updated${pathLabel}`;
      case "read_file":
        return `File read${pathLabel}`;
      case "list_files":
        return "Project files inspected";
      case "delete_file":
        return `File deleted${pathLabel}`;
      default:
        return `${tool} completed`;
    }
  }

  const handleAgentEvent = useCallback(
    (event: AgentStreamEvent) => {
      switch (event.type) {
        case "agent_start":
          addAgentActivity("Agent started", "active");
          return;
        case "planning":
          addAgentActivity(event.message, "active");
          return;
        case "tool_start":
          addAgentActivity(
            getToolStartMessage(event.tool, event.path),
            "active"
          );
          return;
        case "tool_complete":
          addAgentActivity(
            getToolCompleteMessage(event.tool, event.path),
            "complete"
          );
          return;
        case "agent_message":
          addAgentActivity(event.message, "complete");
          return;
        case "agent_complete":
          addAgentActivity("Generation complete", "complete");
          // The edited project arrives with this event. Before this fix the
          // event carried no payload, so every agent edit was computed
          // server-side and then silently discarded by the UI.
          if (event.project && isGeneratedProject(event.project)) {
            setProject(cloneProject(event.project));
          }
          setIsAgentStreaming(false);
          agentStreamingRef.current = false;
          return;
        case "error":
          addAgentActivity(event.message, "error");
          setIsAgentStreaming(false);
          agentStreamingRef.current = false;
          return;
      }
    },
    [addAgentActivity]
  );

  const streamAgent = useCallback(
    async (prompt: string, currentProject: GeneratedProject) => {
      if (agentStreamingRef.current) return;

    const controller = new AbortController();
    agentAbortControllerRef.current = controller;
    agentStreamingRef.current = true;
    setIsAgentStreaming(true);

    try {
      const response = await fetch("/api/agent/stream", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(await getAuthHeaders()),
        },
        body: JSON.stringify({
          prompt,
          project: currentProject,
          useOwnKey: shouldUseOwnKey(),
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        let message = `Agent request failed (${response.status})`;

        try {
          const data = (await response.json()) as { error?: unknown };
          if (typeof data.error === "string" && data.error.trim()) {
            message = data.error;
          }
        } catch {
          // Keep the HTTP status message when the error body is not JSON.
        }

        throw new Error(message);
      }

      if (!response.body) {
        throw new Error("Agent stream returned no response body");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();

        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          const trimmedLine = line.trim();
          if (!trimmedLine) continue;

          try {
            handleAgentEvent(JSON.parse(trimmedLine) as AgentStreamEvent);
          } catch {
            addAgentActivity("Received an invalid agent event", "error");
          }
        }
      }

      const remainingLine = buffer.trim();
      if (remainingLine) {
        try {
          handleAgentEvent(JSON.parse(remainingLine) as AgentStreamEvent);
        } catch {
          addAgentActivity("Received an invalid agent event", "error");
        }
      }

      // Reached only when the stream finished without throwing.
    } catch (error) {
      if (!controller.signal.aborted) {
        addAgentActivity(
          error instanceof Error
            ? error.message
            : "Unable to connect to ANVIX Agent",
          "error"
        );
      }
    } finally {
      if (agentAbortControllerRef.current === controller) {
        agentAbortControllerRef.current = null;
      }
      agentStreamingRef.current = false;
      setIsAgentStreaming(false);
    }
    },
    [addAgentActivity, handleAgentEvent]
  );

  useEffect(() => {
    return () => {
      agentAbortControllerRef.current?.abort();
      agentAbortControllerRef.current = null;
      agentStreamingRef.current = false;
    };
  }, []);

  const consumedAgentPromptRef = useRef<string | null>(null);

  useEffect(() => {
    if (!project || !initialAgentPrompt) return;
    if (consumedAgentPromptRef.current === initialAgentPrompt) return;

    consumedAgentPromptRef.current = initialAgentPrompt;
    setHistory((currentHistory) =>
      pushHistory(currentHistory, cloneProject(project))
    );
    void streamAgent(initialAgentPrompt, project);
  }, [initialAgentPrompt, project, streamAgent]);

  const selectedFile = useMemo(() => {
    if (!project || !selectedFilePath) {
      return null;
    }

    return (
      project.files.find((file) => file.path === selectedFilePath) ?? null
    );
  }, [project, selectedFilePath]);

  const isDirty = useMemo(() => {
    if (!project || !savedProject) {
      return false;
    }

    return JSON.stringify(project) !== JSON.stringify(savedProject);
  }, [project, savedProject]);

  function handleUndo() {
    if (!project || isAgentStreaming) return;

    const result = undoHistory(history, project);
    if (!result) return;

    setHistory(result.history);
    setProject(cloneProject(result.project));
  }

  function handleRedo() {
    if (!project || isAgentStreaming) return;

    const result = redoHistory(history, project);
    if (!result) return;

    setHistory(result.history);
    setProject(cloneProject(result.project));
  }

  function handleExportZip() {
    if (!project) return;
    downloadProjectZip(project);
  }

  /**
   * Cloud id for the Share button: the share link points at the
   * cloud row, so a local-only project is saved to the cloud first
   * (insert once, update after that). Returns null when there is no
   * signed-in user or when the cloud write fails.
   */
  async function ensureCloudProject(): Promise<string | null> {
    if (!supabase || !user || !project) return null;

    if (cloudProjectId) {
      await updateProject(user.id, cloudProjectId, {
        name: project.name,
        framework: project.framework,
        files: project.files.map((file) => ({
          path: file.path,
          content: file.content,
          language: file.language,
        })),
      });
      return cloudProjectId;
    }

    const saved = await insertProject(user.id, {
      name: project.name,
      framework: project.framework,
      files: project.files.map((file) => ({
        path: file.path,
        content: file.content,
        language: file.language,
      })),
    });

    if (!saved) return null;

    setCloudProjectId(saved.id);
    try {
      const raw = window.localStorage.getItem(GENERATED_PROJECT_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        parsed.id = saved.id;
        window.localStorage.setItem(
          GENERATED_PROJECT_STORAGE_KEY,
          JSON.stringify(parsed)
        );
      }
    } catch {
      // The id lives in state too; storage is only a convenience.
    }
    return saved.id;
  }

  function handleAiSubmit() {
    const prompt = aiPrompt.trim();

    if (!prompt || !project || agentStreamingRef.current) return;

    // Snapshot before the agent rewrites the project, so Undo can bring
    // this exact state back.
    setHistory((currentHistory) =>
      pushHistory(currentHistory, cloneProject(project))
    );
    setAiPrompt("");
    setAgentActivities([]);
    void streamAgent(prompt, project);
  }

  function handleAiKeyDown(
    event: React.KeyboardEvent<HTMLTextAreaElement>
  ) {
    if (
      event.key === "Enter" &&
      (event.ctrlKey || event.metaKey)
    ) {
      event.preventDefault();
      handleAiSubmit();
    }
  }

  function handleFileSelect(filePath: string) {
    setSelectedFilePath(filePath);
  }

  function handleContentChange(nextContent: string) {
    if (!project || !selectedFilePath) return;

    setProject((currentProject) => {
      if (!currentProject) {
        return currentProject;
      }

      return {
        ...currentProject,
        files: currentProject.files.map((file) =>
          file.path === selectedFilePath
            ? { ...file, content: nextContent }
            : file
        ),
      };
    });
  }

  function handleSave() {
    if (!project) return;

    const serializedProject = JSON.stringify(project);
    window.localStorage.setItem(
      GENERATED_PROJECT_STORAGE_KEY,
      serializedProject
    );
    setSavedProject(cloneProject(project));

    // Keep a shared link pointing at the latest saved version.
    if (supabase && user && cloudProjectId) {
      void updateProject(user.id, cloudProjectId, {
        name: project.name,
        framework: project.framework,
        files: project.files.map((file) => ({
          path: file.path,
          content: file.content,
          language: file.language,
        })),
      });
    }
  }

  function handleReset() {
    if (!project || !savedProject || !selectedFilePath) return;

    const savedFile = savedProject.files.find(
      (file) => file.path === selectedFilePath
    );

    if (!savedFile) return;

    setProject((currentProject) => {
      if (!currentProject) {
        return currentProject;
      }

      return {
        ...currentProject,
        files: currentProject.files.map((file) =>
          file.path === selectedFilePath
            ? { ...file, content: savedFile.content }
            : file
        ),
      };
    });
  }

  if (!project || !project.files.length) {
    return (
      <div className="flex h-dvh min-h-0 w-full items-center justify-center overflow-hidden bg-chat-canvas px-6 text-white">
        <div className="max-w-md rounded-card border border-line bg-chat-canvas p-8 text-center shadow-popover">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-gold/20 bg-gold/10">
            <Sparkles className="h-5 w-5 text-gold" strokeWidth={1.8} />
          </div>

          <h2 className="mt-5 text-lg font-semibold text-zinc-100">
            No generated project found.
          </h2>

          <p className="mt-3 text-sm leading-6 text-zinc-400">
            Projects are stored in this browser. Generate a project in this browser, or open one from a tab where you created it.
          </p>

          <Button size="sm"
            type="button"
            onClick={() => router.push("/generate")}
            className="mt-6"
          >
            Go to Generate
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div
      className="
        flex
        h-dvh
        min-h-0
        w-full
        flex-col
        overflow-hidden
        bg-chat-canvas
        text-white
      "
    >
      {/* TOP BAR */}
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-line-soft bg-surface px-4">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-gold/20 bg-gold/10">
              <Sparkles
                className="h-4 w-4 text-gold"
                strokeWidth={1.8}
              />
            </div>

            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h1 className="max-w-[260px] truncate text-sm font-semibold text-zinc-200">
                  {projectName}
                </h1>

              </div>

              <p className="text-xs text-zinc-400">
                ANVIX Workspace
              </p>
            </div>
          </div>

          <div className="hidden h-5 w-px bg-fill-strong sm:block" />

          <div className="hidden items-center gap-2 rounded-full border border-line bg-chat-canvas px-2.5 py-1 sm:flex">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            <span className="text-xs font-medium text-zinc-400">
              {isDirty ? "Unsaved" : "Ready"}
            </span>
          </div>
        </div>

        <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto">
          <Button variant="secondary" size="sm"
            type="button"
            className="md:hidden"
            aria-expanded={mobileFilesOpen}
            onClick={() => setMobileFilesOpen((open) => !open)}
            title="Show project files"
          >
            <Folder className="h-4 w-4" aria-hidden="true" />
            Files
          </Button>
          <Button size="sm"
            type="button"
            onClick={handleSave}
            aria-label="Save"
            title="Save your changes"
            disabled={!isDirty}
          >
            <CheckCircle2 className="h-4 w-4" />

            <span className="hidden sm:inline">
              Save
            </span>
          </Button>

          <Button variant="secondary" size="sm"
            type="button"
           
            onClick={handleReset}
            aria-label="Reset"
            disabled={!isDirty || !selectedFilePath}
            title="Discard unsaved edits to this file"
          >
            <RotateCcw className="h-4 w-4" />

            <span className="hidden sm:inline">Reset</span>
          </Button>

          <Button variant="secondary" size="sm"
            type="button"
            onClick={handleUndo}
            aria-label="Undo"
            disabled={!canUndo(history) || isAgentStreaming}
            title="Undo the last agent edit"
           
          >
            <Undo2 className="h-4 w-4" />

            <span className="hidden sm:inline">Undo</span>
          </Button>

          <Button variant="secondary" size="sm"
            type="button"
            onClick={handleRedo}
            aria-label="Redo"
            disabled={!canRedo(history) || isAgentStreaming}
            title="Redo the undone agent edit"
           
          >
            <Redo2 className="h-4 w-4" />

            <span className="hidden sm:inline">Redo</span>
          </Button>

          <ShareButton
            resourceType="project"
            resourceId={cloudProjectId}
            ensureResourceId={ensureCloudProject}
            resourceLabel="project"
          />

          <GitHubPushButton project={project} />

          <Button variant="secondary" size="sm"
            type="button"
            onClick={handleExportZip}
            aria-label="Export"
            disabled={!project}
            title="Download the project as a ZIP file"
           
          >
            <Download className="h-4 w-4" />

            <span className="hidden sm:inline">Export</span>
          </Button>

          {/* Deploy does not exist yet — disabled and labelled, not a
              gold button that silently does nothing. */}
          <Button variant="outline" size="sm"
            type="button"
            disabled
            title="Deployments coming soon"
          >
            <Rocket className="h-4 w-4" />

            <span className="hidden sm:inline">
              Deploy — soon
            </span>
          </Button>
        </div>
      </header>

      {/* BODY */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* Mobile file explorer (audit M-23): same tree, overlay. */}
        {mobileFilesOpen && (
          <aside className="absolute inset-y-0 left-0 z-30 flex w-[260px] max-w-[85vw] flex-col overflow-hidden border-r border-line bg-chat-canvas shadow-popover md:hidden">
            <div className="flex min-h-11 shrink-0 items-center justify-between border-b border-line-soft px-3">
              <span className="text-xs font-semibold uppercase tracking-[0.14em] text-zinc-400">
                Explorer
              </span>
              <Button variant="ghost" size="sm" type="button" onClick={() => setMobileFilesOpen(false)}>
                Close
              </Button>
            </div>
            <div className="min-h-0 flex-1 overflow-hidden">
              <FileExplorer
                files={project.files}
                projectName={project.name}
                selectedFile={selectedFilePath ?? undefined}
                onFileSelect={(path) => {
                  handleFileSelect(path);
                  setMobileFilesOpen(false);
                }}
              />
            </div>
          </aside>
        )}

        {/* SIDEBAR */}
        <aside className="hidden min-h-0 w-[200px] shrink-0 flex-col overflow-hidden border-r border-line-soft bg-chat-canvas md:flex lg:w-[220px]">
          <div className="flex h-11 shrink-0 items-center justify-between border-b border-line-soft px-3">
            <div className="flex items-center gap-2">
              <Folder className="h-4 w-4 text-zinc-400" />

              <span className="text-xs font-semibold uppercase tracking-[0.14em] text-zinc-400">
                Explorer
              </span>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-hidden">
            <FileExplorer
              files={project.files}
              projectName={project.name}
              selectedFile={selectedFilePath ?? undefined}
              onFileSelect={handleFileSelect}
            />
          </div>

          <div className="shrink-0 border-t border-line-soft p-3">
            <div className="flex items-center gap-2 rounded-lg border border-line bg-chat-canvas px-2.5 py-2">
              <Code2 className="h-4 w-4 text-gold" />

              <div className="min-w-0">
                <p className="truncate text-xs font-medium text-zinc-400">
                  {project.framework === "nextjs" ? "Next.js" : project.framework}
                </p>

                <p className="text-xs text-zinc-400">
                  Application
                </p>
              </div>
            </div>
          </div>
        </aside>

        {/* MAIN */}
        <main id="main-content" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {/* TOOLBAR */}
          <div className="flex h-11 shrink-0 items-center justify-between border-b border-line-soft bg-surface px-3">
            <div className="flex items-center gap-1">
              <Button variant="ghost" size="sm"
                type="button"
                onClick={() => setActiveView("code")}
                className={`gap-2 rounded-lg px-3 text-xs font-medium ${
                  activeView === "code"
                    ? "bg-gold/10 text-gold hover:bg-gold/10 hover:text-gold"
                    : "text-zinc-400 hover:bg-transparent hover:text-zinc-300"
                }`}
              >
                <Code2 className="h-4 w-4" />
                Code
              </Button>

              <Button variant="ghost" size="sm"
                type="button"
                onClick={() => setActiveView("preview")}
                className={`gap-2 rounded-lg px-3 text-xs font-medium ${
                  activeView === "preview"
                    ? "bg-gold/10 text-gold hover:bg-gold/10 hover:text-gold"
                    : "text-zinc-400 hover:bg-transparent hover:text-zinc-300"
                }`}
              >
                <Eye className="h-4 w-4" />
                Preview
              </Button>
            </div>

            <div className="hidden items-center gap-3 sm:flex">
              <div className="flex items-center gap-1.5 text-xs text-zinc-400">
                <Terminal className="h-4 w-4" />
                Console
              </div>

              <div className="h-3 w-px bg-fill-strong" />

              <div className="flex items-center gap-1.5 text-xs text-zinc-400">
                <CheckCircle2 className="h-4 w-4 text-emerald-400/70" />
                {isDirty ? "Unsaved" : "Ready"}
              </div>
            </div>
          </div>

          {/* EDITOR / PREVIEW */}
          <div className="min-h-0 flex-1 overflow-hidden">
            <CodePreview
              file={selectedFile}
              view={activeView}
              isDirty={isDirty}
              onContentChange={handleContentChange}
              onSave={handleSave}
              onReset={handleReset}
            />
          </div>

          {/* AI BAR */}
          <div className="shrink-0 border-t border-line-soft bg-chat-canvas p-3">
            {agentActivities.length > 0 && (
              <div className="mb-3 rounded-xl border border-line bg-chat-canvas px-3 py-2.5">
                <div className="mb-2 flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <Bot className="h-4 w-4 text-gold" />
                    <span className="text-xs font-semibold uppercase tracking-[0.14em] text-zinc-400">
                      ANVIX Agent
                    </span>
                  </div>

                  <span className="text-xs text-zinc-400">
                    {isAgentStreaming ? "Working" : "Idle"}
                  </span>
                </div>

                <div className="max-h-28 space-y-1 overflow-y-auto">
                  {agentActivities.map((activity) => (
                    <div
                      key={activity.id}
                      className="flex items-start gap-1.5 text-xs leading-4"
                    >
                      <span
                        className={
                          activity.status === "error"
                            ? "text-red-400"
                            : activity.status === "complete"
                              ? "text-emerald-400"
                              : "text-gold"
                        }
                      >
                        {activity.status === "error"
                          ? "!"
                          : activity.status === "complete"
                            ? "✓"
                            : "●"}
                      </span>
                      <span
                        className={
                          activity.status === "error"
                            ? "text-red-300"
                            : "text-zinc-400"
                        }
                      >
                        {activity.text}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="rounded-xl border border-line bg-chat-canvas transition focus-within:border-gold/20">
              <div className="flex items-end gap-2 px-3 py-2.5">
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-gold/20 bg-gold/10">
                  <Bot
                    className="h-4 w-4 text-gold"
                    strokeWidth={1.8}
                  />
                </div>

                <label htmlFor="workspace-ai-prompt" className="sr-only">
                  Ask ANVIX to change or improve your app
                </label>
                <textarea
                  id="workspace-ai-prompt"
                  value={aiPrompt}
                  onChange={(event) =>
                    setAiPrompt(event.target.value)
                  }
                  onKeyDown={handleAiKeyDown}
                  rows={1}
                  placeholder="Ask ANVIX to change or improve your app..."
                  className="max-h-28 min-h-7 flex-1 resize-none bg-transparent py-1 text-xs leading-5 text-zinc-200 outline-none placeholder:text-zinc-400"
                />

                <Button size="icon-sm"
                  type="button"
                  onClick={handleAiSubmit}
                  disabled={!aiPrompt.trim() || isAgentStreaming}
                  aria-label="Send AI request"
                  className="shrink-0"
                >
                  <Sparkles className="h-4 w-4" />
                </Button>
              </div>

              <div className="flex items-center justify-between border-t border-line-soft px-3 py-1.5">
                <span className="text-xs text-zinc-400">
                  Describe a change in natural language
                </span>

                <div className="hidden items-center gap-1.5 sm:flex">
                  <kbd className="rounded border border-line-soft px-1.5 py-0.5 text-xs text-zinc-400">
                    Ctrl
                  </kbd>

                  <span className="text-xs text-zinc-800">
                    +
                  </span>

                  <kbd className="rounded border border-line-soft px-1.5 py-0.5 text-xs text-zinc-400">
                    Enter
                  </kbd>

                  <span className="text-xs text-zinc-800">
                    to send
                  </span>
                </div>
              </div>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}