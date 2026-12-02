import Box from '@material-ui/core/Box';
import Table from '@material-ui/core/Table';
import TableBody from '@material-ui/core/TableBody';
import TableCell from '@material-ui/core/TableCell';
import TableRow from '@material-ui/core/TableRow';
import Typography from '@material-ui/core/Typography';
import { makeStyles } from '@material-ui/core/styles';
import type { ComplexitySnapshot } from '@internal/backstage-plugin-complexity-common';
import {
  BAND_LABEL,
  Band,
  bandFor,
  formatNumber,
  seriesOf,
  shortCommit,
  summariseTrend,
  TrendSummary,
} from '../view';
import { Sparkline } from './Sparkline';

const BAND_COLOR: Record<Band, string> = {
  good: '#2e7d32',
  moderate: '#ed6c02',
  high: '#c62828',
};

const useStyles = makeStyles(theme => ({
  stat: { minWidth: 72 },
  value: { fontSize: 28, lineHeight: 1.1, fontWeight: 600 },
  mono: { fontFamily: 'monospace', fontSize: 12, wordBreak: 'break-all' },
  badge: {
    display: 'inline-block',
    borderRadius: 4,
    padding: '0 6px',
    color: '#fff',
    fontSize: 12,
    fontWeight: 600,
    whiteSpace: 'nowrap',
  },
  section: { marginTop: theme.spacing(2) },
}));

const TOP_HOTSPOTS = 5;

function Stat(props: { label: string; value: string; color?: string }) {
  const classes = useStyles();
  return (
    <div className={classes.stat}>
      <Typography className={classes.value} style={{ color: props.color }}>
        {props.value}
      </Typography>
      <Typography variant="caption" color="textSecondary">
        {props.label}
      </Typography>
    </div>
  );
}

function describeTrend(trend: TrendSummary | undefined, count: number) {
  if (!trend) return '';
  if (trend.direction === 'same') return `no change over ${count} snapshots`;
  const word = trend.direction === 'better' ? 'down' : 'up';
  return `${word} ${Math.abs(trend.change)} over ${count} snapshots (${
    trend.first
  } to ${trend.last})`;
}

const TREND_COLOR = {
  worse: BAND_COLOR.high,
  better: BAND_COLOR.good,
  same: '#757575',
} as const;

function TrendRow(props: { label: string; values: number[]; color: string }) {
  const trend = summariseTrend(props.values);
  return (
    <Box display="flex" alignItems="center" style={{ gap: 12 }}>
      <Box width={110}>
        <Typography variant="body2">{props.label}</Typography>
      </Box>
      <Sparkline
        values={props.values}
        color={props.color}
        label={`${props.label} trend`}
      />
      <Typography
        variant="caption"
        style={{ color: TREND_COLOR[trend?.direction ?? 'same'] }}
      >
        {describeTrend(trend, props.values.length)}
      </Typography>
    </Box>
  );
}

/**
 * What the card shows once there is at least one snapshot. Pure view:
 * `snapshots` is oldest first, the last one is "now".
 */
export function ComplexityCardContent(props: {
  snapshots: ComplexitySnapshot[];
}) {
  const classes = useStyles();
  const latest = props.snapshots[props.snapshots.length - 1];
  const r = latest.report;
  const maxBand = bandFor(r.max);
  const commit = shortCommit(r.commit);
  const when = r.generatedAt.slice(0, 10);

  return (
    <>
      <Box display="flex" alignItems="flex-start" style={{ gap: 24 }}>
        <div className={classes.stat}>
          <Typography
            className={classes.value}
            style={{ color: BAND_COLOR[maxBand] }}
            data-testid="max-value"
          >
            {r.max}
          </Typography>
          <Typography variant="caption" color="textSecondary">
            Max{' '}
            <span
              className={classes.badge}
              style={{ backgroundColor: BAND_COLOR[maxBand] }}
            >
              {BAND_LABEL[maxBand]}
            </span>
          </Typography>
        </div>
        <Stat label="Median" value={formatNumber(r.median)} />
        <Stat
          label="Over 10"
          value={String(r.over10)}
          color={r.over10 > 0 ? BAND_COLOR.moderate : undefined}
        />
        <Stat
          label="Over 20"
          value={String(r.over20)}
          color={r.over20 > 0 ? BAND_COLOR.high : undefined}
        />
        <Stat label="Methods" value={String(r.methodCount)} />
      </Box>

      {r.basis === 'methods-above-1' && (
        <Typography
          variant="caption"
          color="textSecondary"
          component="p"
          style={{ marginTop: 8 }}
        >
          Median and method count only cover methods with complexity above 1,
          because the source (CA1502) does not report simple methods.
        </Typography>
      )}

      <div className={classes.section}>
        <Typography variant="subtitle2">Top hotspots</Typography>
        {r.hotspots.length === 0 ? (
          <Typography variant="body2" color="textSecondary">
            No methods reported.
          </Typography>
        ) : (
          <Table size="small" aria-label="Top hotspots">
            <TableBody>
              {r.hotspots.slice(0, TOP_HOTSPOTS).map((h, i) => (
                <TableRow key={`${h.file}-${h.line}-${h.symbol}-${i}`}>
                  <TableCell style={{ width: 56, padding: '4px 8px' }}>
                    <span
                      className={classes.badge}
                      style={{
                        backgroundColor: BAND_COLOR[bandFor(h.complexity)],
                      }}
                    >
                      {h.complexity}
                    </span>
                  </TableCell>
                  <TableCell style={{ padding: '4px 8px' }}>
                    <Typography variant="body2">{h.symbol}</Typography>
                    {h.file && (
                      <Typography
                        className={classes.mono}
                        color="textSecondary"
                      >
                        {h.file}
                        {h.line ? `:${h.line}` : ''}
                      </Typography>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>

      <div className={classes.section}>
        <Typography variant="subtitle2">Trend</Typography>
        {props.snapshots.length < 2 ? (
          <Typography variant="body2" color="textSecondary">
            The trend appears after the second snapshot.
          </Typography>
        ) : (
          <>
            <TrendRow
              label="Max"
              values={seriesOf(props.snapshots, s => s.report.max)}
              color="#1565c0"
            />
            <TrendRow
              label="Methods over 10"
              values={seriesOf(props.snapshots, s => s.report.over10)}
              color="#ed6c02"
            />
          </>
        )}
      </div>

      <Box mt={2}>
        <Typography variant="caption" color="textSecondary">
          Snapshot {when}
          {commit ? ` · commit ${commit}` : ''}
          {r.branch ? ` · ${r.branch}` : ''} ·{' '}
          {r.tool.name === 'roslyn-ca1502'
            ? 'Roslyn CA1502'
            : 'Microsoft.CodeAnalysis.Metrics'}
        </Typography>
      </Box>
    </>
  );
}
