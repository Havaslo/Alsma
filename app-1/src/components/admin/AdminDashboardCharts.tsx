import type { ReactNode } from "react";

import type { DashboardAnalyticsSnapshot } from "@/components/admin/admin-dashboard-analytics";

type ChartTone = "blue" | "orange" | "pink" | "purple" | "teal";

const toneClasses: Record<
  ChartTone,
  { readonly fill: string; readonly text: string }
> = {
  blue: { fill: "bg-dashboard-blue", text: "text-dashboard-blue" },
  orange: { fill: "bg-dashboard-orange", text: "text-dashboard-orange" },
  pink: { fill: "bg-dashboard-pink", text: "text-dashboard-pink" },
  purple: { fill: "bg-dashboard-purple", text: "text-dashboard-purple" },
  teal: { fill: "bg-dashboard-teal", text: "text-dashboard-teal" },
};

// A single-point series (for example "day" period) has no step between points,
// so dividing by length - 1 produced NaN coordinates and broke the SVG path.
const xAt = (index: number, count: number, left: number, right: number) =>
  count <= 1
    ? (left + right) / 2
    : left + (index * (right - left)) / (count - 1);

const buildChartPoints = (
  values: readonly number[],
  maximum: number,
  right: number,
) => {
  const left = 52;
  const top = 18;
  const bottom = 220;
  const safeMaximum = maximum > 0 ? maximum : 1;
  return values.map((value, index) => ({
    x: xAt(index, values.length, left, right),
    y: bottom - (value / safeMaximum) * (bottom - top),
  }));
};

const buildSmoothPath = (
  points: readonly { readonly x: number; readonly y: number }[],
) => {
  if (!points.length) return "";
  return points.slice(1).reduce((path, point, index) => {
    const previous = points[index];
    const midpoint = (previous.x + point.x) / 2;
    return `${path} C ${midpoint} ${previous.y}, ${midpoint} ${point.y}, ${point.x} ${point.y}`;
  }, `M ${points[0].x} ${points[0].y}`);
};

const AreaChart = ({
  labels,
  maximum,
  tone,
  values,
  wide = false,
}: {
  readonly labels: readonly string[];
  readonly maximum: number;
  readonly tone: ChartTone;
  readonly values: readonly number[];
  readonly wide?: boolean;
}) => {
  const chartWidth = wide ? 1_500 : 720;
  const chartRight = chartWidth - 20;
  const points = buildChartPoints(values, maximum, chartRight);
  const linePath = buildSmoothPath(points);
  const areaPath = `${linePath} L ${chartRight} 220 L 52 220 Z`;

  return (
    <div className="mt-6 overflow-hidden rounded-2xl border border-line p-3">
      <svg
        aria-label="График динамики"
        className={`h-64 w-full ${toneClasses[tone].text}`}
        role="img"
        viewBox={`0 0 ${chartWidth} 260`}
      >
        {[0, 1, 2, 3, 4].map((line) => {
          const y = 18 + line * 50.5;
          const label = Math.round(maximum - (maximum / 4) * line);
          return (
            <g className="text-line" key={line}>
              <line
                stroke="currentColor"
                strokeWidth="1"
                x1="52"
                x2={chartRight}
                y1={y}
                y2={y}
              />
              <text
                className="fill-muted-ui-foreground text-[10px]"
                textAnchor="end"
                x="43"
                y={y + 4}
              >
                {label.toLocaleString("ru-RU")}
              </text>
            </g>
          );
        })}
        {labels.map((label, index) => {
          const x = xAt(index, labels.length, 52, chartRight);
          return (
            <g className="text-line" key={label}>
              <line
                stroke="currentColor"
                strokeWidth="1"
                x1={x}
                x2={x}
                y1="18"
                y2="220"
              />
              <text
                className="fill-muted-ui-foreground text-[10px]"
                textAnchor={
                  index === 0
                    ? "start"
                    : index === labels.length - 1
                      ? "end"
                      : "middle"
                }
                x={x}
                y="245"
              >
                {label}
              </text>
            </g>
          );
        })}
        <path d={areaPath} fill="currentColor" fillOpacity="0.12" />
        <path
          d={linePath}
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="3"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    </div>
  );
};

const ChartCard = ({
  children,
  description,
  title,
}: {
  readonly children: ReactNode;
  readonly description: string;
  readonly title: string;
}) => (
  <article className="rounded-3xl border border-line bg-brand-foreground p-5">
    <div className="flex items-start justify-between gap-4">
      <div>
        <h3 className="text-2xl font-semibold">{title}</h3>
        <p className="mt-2 text-sm leading-6 text-muted-ui-foreground">
          {description}
        </p>
      </div>
      <button className="text-xs font-semibold text-brand" type="button">
        Детализация
      </button>
    </div>
    {children}
  </article>
);

const DonutChart = ({
  values = [],
}: {
  readonly values?: readonly number[];
}) => {
  const total = Math.max(
    1,
    values.reduce((sum, value) => sum + value, 0),
  );
  const percent = (value: number) => `${Math.round((value / total) * 100)}%`;
  const segments = [
    {
      label: "Звонки",
      offset: 0,
      tone: "teal" as const,
      value: percent(values[0] ?? 0),
    },
    {
      label: "MAX",
      offset: -52,
      tone: "orange" as const,
      value: percent(values[1] ?? 0),
    },
    {
      label: "VK",
      offset: -75,
      tone: "purple" as const,
      value: percent(values[2] ?? 0),
    },
    {
      label: "Чат на сайте",
      offset: -91,
      tone: "blue" as const,
      value: percent(values[3] ?? 0),
    },
  ];

  return (
    <div className="mt-6 grid items-center gap-6 lg:grid-cols-[14rem_1fr]">
      <svg
        aria-label="Распределение переданных обращений по каналам"
        className="-rotate-90"
        role="img"
        viewBox="0 0 160 160"
      >
        {segments.map((segment) => (
          <circle
            className={toneClasses[segment.tone].text}
            cx="80"
            cy="80"
            fill="none"
            key={segment.label}
            pathLength="100"
            r="56"
            stroke="currentColor"
            strokeDasharray={`${Number.parseInt(segment.value)} ${100 - Number.parseInt(segment.value)}`}
            strokeDashoffset={segment.offset}
            strokeWidth="28"
          />
        ))}
      </svg>
      <div className="space-y-3">
        {segments.map((segment) => (
          <div
            className="flex items-center gap-3 rounded-2xl bg-page px-4 py-3"
            key={segment.label}
          >
            <span
              className={`size-3 rounded-full ${toneClasses[segment.tone].fill}`}
            />
            <span className="text-sm text-muted-ui-foreground">
              {segment.label}
            </span>
            <strong
              className={`ml-auto text-sm ${toneClasses[segment.tone].text}`}
            >
              {segment.value}
            </strong>
          </div>
        ))}
      </div>
    </div>
  );
};

const ColumnChart = ({ values }: { readonly values: readonly number[] }) => {
  const columns = [
    { label: "Утро", tone: "blue" as const, value: values[0] },
    { label: "День", tone: "orange" as const, value: values[1] },
    { label: "После 14", tone: "purple" as const, value: values[2] },
    { label: "Вечер", tone: "pink" as const, value: values[3] },
    { label: "Поздно", tone: "teal" as const, value: values[4] },
  ];
  // Without data Math.max(...values) is 0 and every bar height becomes NaN%.
  const maximum = Math.max(1, ...values) * 1.08;

  return (
    <div className="mt-6 grid h-64 grid-cols-5 items-end gap-4 rounded-2xl border border-line px-6 pt-8 pb-4">
      {columns.map((column) => (
        <div
          className="flex h-full flex-col items-center justify-end gap-3"
          key={column.label}
        >
          <div
            className={`w-10 rounded-t-xl ${toneClasses[column.tone].fill}`}
            style={{ height: `${(column.value / maximum) * 100}%` }}
          />
          <span className="text-center text-xs text-muted-ui-foreground">
            {column.label}
          </span>
        </div>
      ))}
    </div>
  );
};

const StatusBars = ({ values }: { readonly values: readonly number[] }) => {
  const first = Math.max(1, values[0] ?? 0);
  const rows = [
    {
      change: "",
      label: "Всего обращений",
      value: values[0],
      width: "100%",
    },
    {
      change: "",
      label: "Текущие уточнения",
      value: values[1],
      width: `${((values[1] ?? 0) / first) * 100}%`,
    },
    {
      change: "",
      label: "В работе",
      value: values[2],
      width: `${((values[2] ?? 0) / first) * 100}%`,
    },
    {
      change: "",
      label: "Передано менеджеру",
      value: values[3],
      width: `${((values[3] ?? 0) / first) * 100}%`,
    },
  ];

  return (
    <div className="mt-7 space-y-4">
      {rows.map((row) => (
        <div key={row.label}>
          <div className="flex items-center text-sm">
            <span>{row.label}</span>
            <strong className="ml-auto text-dashboard-blue">{row.value}</strong>
            {row.change && (
              <span className="ml-3 text-xs text-muted-ui-foreground">
                {row.change}
              </span>
            )}
          </div>
          <div className="mt-2 h-8 overflow-hidden rounded-xl bg-page p-1">
            <div
              className="flex h-full items-center rounded-lg bg-dashboard-blue px-3 text-xs font-semibold text-brand-foreground"
              style={{ width: row.width }}
            >
              {row.label}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
};

export const AdminDashboardCharts = ({
  snapshot,
}: {
  readonly snapshot: DashboardAnalyticsSnapshot;
}) => (
  <div className="mt-6 grid gap-4 xl:grid-cols-2">
    <ChartCard
      description="Звонки и сообщения по всем каналам за смену с разбивкой по времени."
      title="Кол-во обращений"
    >
      <AreaChart
        labels={["06:00", "08:00", "10:00", "12:00", "14:00", "16:00", "18:00"]}
        maximum={snapshot.contactsMaximum}
        tone="blue"
        values={snapshot.contacts}
      />
    </ChartCard>
    <ChartCard
      description="Обращения, которые были отработаны без участия менеджера."
      title="Обработано AI-агентом"
    >
      <AreaChart
        labels={["06:00", "08:00", "10:00", "12:00", "14:00", "16:00", "18:00"]}
        maximum={snapshot.aiMaximum}
        tone="purple"
        values={snapshot.aiHandled}
      />
    </ChartCard>
    <ChartCard
      description="Переводы звонков и диалогов на менеджера по статусам обработки."
      title="Передано менеджеру"
    >
      <div className="mt-6 flex items-end justify-between rounded-2xl border border-line bg-page p-5">
        <div>
          <p className="text-sm text-muted-ui-foreground">
            Всего передано менеджеру
          </p>
          <strong className="mt-2 block text-4xl">
            {snapshot.managerTotal}
          </strong>
        </div>
        <span className="text-sm">за выбранный период</span>
      </div>
      <DonutChart values={snapshot.channelCounts} />
    </ChartCard>
    <ChartCard
      description="Заявки и бронирования, которые были созданы в течение выбранного периода."
      title="Создано заявок"
    >
      <StatusBars values={snapshot.requestCounts} />
    </ChartCard>
    <ChartCard
      description="Динамика подтверждённых броней по времени."
      title="Создано броней"
    >
      <ColumnChart values={snapshot.bookingColumns} />
    </ChartCard>
    <ChartCard
      description="Рост суммы подтверждённых броней по времени."
      title="Сумма броней"
    >
      <AreaChart
        labels={["06:00", "08:00", "10:00", "12:00", "14:00", "16:00", "18:00"]}
        maximum={snapshot.revenueMaximum}
        tone="orange"
        values={snapshot.revenue}
      />
    </ChartCard>
    <div className="xl:col-span-2">
      <ChartCard
        description="График загрузки звонками по ключевым интервалам смены."
        title="Динамика входящих звонков"
      >
        <AreaChart
          labels={[
            "07:00",
            "08:30",
            "10:00",
            "11:30",
            "12:30",
            "14:00",
            "15:30",
            "17:00",
            "18:30",
          ]}
          maximum={snapshot.incomingMaximum}
          tone="teal"
          values={snapshot.incomingCalls}
          wide
        />
      </ChartCard>
    </div>
  </div>
);
