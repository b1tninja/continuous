import { getLastNPathParts } from "core/util/uri";
import { MouseEventHandler } from "react";
import FileIcon from "../../FileIcon";
import { ToolTip } from "../../gui/Tooltip";

export interface FileInfoProps {
  filepath: string;
  onClick?: MouseEventHandler<HTMLElement>;
  range?: string;
}

export const FileInfo = ({ filepath, range, onClick }: FileInfoProps) => {
  // A name that opens the file is a button; one that does not stays plain
  const Wrapper = onClick ? "button" : "div";
  return (
    <ToolTip
      style={{
        maxWidth: "200px",
        textAlign: "left",
        whiteSpace: "normal",
        wordBreak: "break-word",
      }}
      content={filepath}
      place="top-end"
    >
      <Wrapper
        {...(onClick ? { type: "button", onClick } : {})}
        className={`flex flex-row items-center gap-0.5 select-none ${onClick ? "cursor-pointer border-none bg-transparent p-0 text-inherit hover:underline" : ""}`}
      >
        <div>
          <FileIcon height="20px" width="20px" filename={filepath} />
        </div>
        <span className="line-clamp-1 break-all">
          {getLastNPathParts(filepath, 1)}
          {range && ` ${range}`}
        </span>
      </Wrapper>
    </ToolTip>
  );
};
