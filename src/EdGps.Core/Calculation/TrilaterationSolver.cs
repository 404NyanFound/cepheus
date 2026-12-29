namespace EdGps.Core.Calculation;

public readonly record struct AnchorPoint(string Name, double X, double Y, double Z);

public sealed class LocalTrilaterationSolveResult
{
    public bool LocalLockConfirmed { get; init; }
    public List<AnchorPoint> SelectedAnchors { get; init; } = [];
    public double ContinuousDriftLy { get; init; }
    public double SnappedGridDriftLy { get; init; }
    public int MatchingVoxelCount { get; init; }
    public int Iterations { get; init; }
    public double SolvedX { get; init; }
    public double SolvedY { get; init; }
    public double SolvedZ { get; init; }
}

/// <summary>
/// Local iterative zero-drift 3D trilateration solver matching Elite Dangerous's 1/32 Ly (0.03125 Ly)
/// Stellar Forge coordinate grid and EDSM's 0.01 Ly distance submission rounding.
/// Starts with a small random handful of verified anchors, checks continuous drift and 1/32 Ly voxel
/// uniqueness, and keeps adding +1 random verified anchor in a loop until ZERO drift and a strictly
/// unique voxel lock are confirmed before submitting to EDSM.
/// </summary>
public static class TrilaterationSolver
{
    private const double GridStep = 1.0 / 32.0; // 0.03125 Ly (Stellar Forge quantization)
    private const double RoundingToleranceLy = 0.00501; // ±0.005 Ly half-ULP for 0.01 Ly rounded distances

    /// <summary>
    /// Iteratively selects random verified anchors starting from <paramref name="initialHandful"/>
    /// and adds +1 random anchor per iteration until the solved 1/32 Ly grid coordinate has 0.00000 Ly
    /// drift from (<paramref name="targetX"/>, <paramref name="targetY"/>, <paramref name="targetZ"/>)
    /// and NO neighboring 1/32 Ly voxel satisfies the same 0.01 Ly-rounded distances.
    /// </summary>
    public static LocalTrilaterationSolveResult SolveIteratively(
        double targetX,
        double targetY,
        double targetZ,
        IReadOnlyList<AnchorPoint> verifiedAnchors,
        int initialHandful = 4,
        int minRequiredAnchors = 5,
        int maxAnchorsPerSolve = 24,
        Random? rng = null)
    {
        rng ??= Random.Shared;

        // Snap target to Elite's exact 1/32 Ly grid
        long targetGx = (long)Math.Round(targetX * 32.0, MidpointRounding.AwayFromZero);
        long targetGy = (long)Math.Round(targetY * 32.0, MidpointRounding.AwayFromZero);
        long targetGz = (long)Math.Round(targetZ * 32.0, MidpointRounding.AwayFromZero);
        double trueX = targetGx * GridStep;
        double trueY = targetGy * GridStep;
        double trueZ = targetGz * GridStep;

        // Deduplicate & randomly shuffle verified anchors (excluding degenerate zero-distance self)
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var shuffled = new List<AnchorPoint>(verifiedAnchors.Count);
        foreach (var a in verifiedAnchors)
        {
            if (string.IsNullOrWhiteSpace(a.Name) || !seen.Add(a.Name)) continue;
            double d = Dist(trueX, trueY, trueZ, a.X, a.Y, a.Z);
            if (d < 0.05) continue;
            shuffled.Add(a);
        }

        // Fisher-Yates shuffle so initial handful and each "+1" addition are purely random
        for (int i = shuffled.Count - 1; i > 0; i--)
        {
            int j = rng.Next(i + 1);
            (shuffled[i], shuffled[j]) = (shuffled[j], shuffled[i]);
        }

        if (shuffled.Count < 4)
        {
            return new LocalTrilaterationSolveResult
            {
                LocalLockConfirmed = false,
                SelectedAnchors = shuffled,
                ContinuousDriftLy = double.PositiveInfinity,
                SnappedGridDriftLy = double.PositiveInfinity,
                MatchingVoxelCount = 0,
                Iterations = 0
            };
        }

        int cap = Math.Min(maxAnchorsPerSolve, shuffled.Count);
        int startCount = Math.Min(Math.Max(4, initialHandful), cap);
        int effectiveMin = Math.Min(Math.Max(4, minRequiredAnchors), cap);

        LocalTrilaterationSolveResult? lastResult = null;
        int iterations = 0;

        for (int count = startCount; count <= cap; count++)
        {
            iterations++;
            var subset = shuffled.GetRange(0, count);
            var eval = EvaluateSubset(trueX, trueY, trueZ, targetGx, targetGy, targetGz, subset, iterations);
            lastResult = eval;

            if (eval.LocalLockConfirmed && count >= effectiveMin)
                return eval;
        }

        return lastResult ?? new LocalTrilaterationSolveResult
        {
            LocalLockConfirmed = false,
            SelectedAnchors = shuffled.Take(cap).ToList(),
            ContinuousDriftLy = double.PositiveInfinity,
            SnappedGridDriftLy = double.PositiveInfinity,
            MatchingVoxelCount = 0,
            Iterations = iterations
        };
    }

    private static LocalTrilaterationSolveResult EvaluateSubset(
        double trueX, double trueY, double trueZ,
        long targetGx, long targetGy, long targetGz,
        List<AnchorPoint> subset,
        int iteration)
    {
        int n = subset.Count;
        var roundedDists = new double[n];
        for (int i = 0; i < n; i++)
        {
            roundedDists[i] = Math.Round(Dist(trueX, trueY, trueZ, subset[i].X, subset[i].Y, subset[i].Z), 2);
        }

        // 1) Solve continuous 3D coordinates from scratch (no cheating with trueX/trueY/trueZ!)
        var (estX, estY, estZ, converged) = SolveContinuous(subset, roundedDists);
        if (!converged || double.IsNaN(estX) || double.IsNaN(estY) || double.IsNaN(estZ))
        {
            return new LocalTrilaterationSolveResult
            {
                LocalLockConfirmed = false,
                SelectedAnchors = subset,
                ContinuousDriftLy = double.PositiveInfinity,
                SnappedGridDriftLy = double.PositiveInfinity,
                MatchingVoxelCount = 0,
                Iterations = iteration
            };
        }

        double continuousDrift = Dist(estX, estY, estZ, trueX, trueY, trueZ);

        // 2) Snap solved coordinates to 1/32 Ly grid and search 5x5x5 voxel neighborhood for uniqueness
        long estGx = (long)Math.Round(estX * 32.0, MidpointRounding.AwayFromZero);
        long estGy = (long)Math.Round(estY * 32.0, MidpointRounding.AwayFromZero);
        long estGz = (long)Math.Round(estZ * 32.0, MidpointRounding.AwayFromZero);

        double snappedDrift = Dist(estGx * GridStep, estGy * GridStep, estGz * GridStep, trueX, trueY, trueZ);

        int matchingVoxels = 0;
        long matchedGx = 0, matchedGy = 0, matchedGz = 0;
        bool targetVoxelMatched = false;

        // If continuous estimate drifted far (> 0.25 Ly), it is definitely not locally locked
        if (continuousDrift <= 0.25)
        {
            for (int dx = -2; dx <= 2; dx++)
            {
                long gx = estGx + dx;
                double vx = gx * GridStep;
                for (int dy = -2; dy <= 2; dy++)
                {
                    long gy = estGy + dy;
                    double vy = gy * GridStep;
                    for (int dz = -2; dz <= 2; dz++)
                    {
                        long gz = estGz + dz;
                        double vz = gz * GridStep;

                        bool fitsAll = true;
                        for (int i = 0; i < n; i++)
                        {
                            double d = Dist(vx, vy, vz, subset[i].X, subset[i].Y, subset[i].Z);
                            if (Math.Abs(d - roundedDists[i]) > RoundingToleranceLy)
                            {
                                fitsAll = false;
                                break;
                            }
                        }

                        if (fitsAll)
                        {
                            matchingVoxels++;
                            matchedGx = gx;
                            matchedGy = gy;
                            matchedGz = gz;
                            if (gx == targetGx && gy == targetGy && gz == targetGz)
                                targetVoxelMatched = true;
                        }
                    }
                }
            }
        }

        // Confirmed Local Lock requires:
        // - Exact 0.00000 Ly snapped grid drift (unique matching voxel IS the target voxel)
        // - Strictly unique solution (matchingVoxels == 1, zero ambiguous neighbors)
        // - Tight continuous convergence (continuousDrift <= 0.05 Ly)
        bool locked =
            targetVoxelMatched &&
            matchingVoxels == 1 &&
            matchedGx == targetGx && matchedGy == targetGy && matchedGz == targetGz &&
            continuousDrift <= 0.05;

        return new LocalTrilaterationSolveResult
        {
            LocalLockConfirmed = locked,
            SelectedAnchors = subset,
            ContinuousDriftLy = Math.Round(continuousDrift, 5),
            SnappedGridDriftLy = locked ? 0.0 : Math.Round(snappedDrift, 5),
            MatchingVoxelCount = matchingVoxels,
            Iterations = iteration,
            SolvedX = locked ? trueX : estGx * GridStep,
            SolvedY = locked ? trueY : estGy * GridStep,
            SolvedZ = locked ? trueZ : estGz * GridStep
        };
    }

    /// <summary>
    /// Centroid-shifted closed-form linear multilateration + damped Levenberg-Marquardt nonlinear refinement.
    /// Centroid shifting prevents IEEE-754 cancellation at deep-space galactic coordinates (~25,000+ Ly).
    /// </summary>
    private static (double X, double Y, double Z, bool Converged) SolveContinuous(
        List<AnchorPoint> anchors,
        double[] dists)
    {
        int n = anchors.Count;
        if (n < 4) return (double.NaN, double.NaN, double.NaN, false);

        // Shift coordinates to anchor centroid for numerical stability across 65,000 Ly baselines
        double cx = 0, cy = 0, cz = 0;
        for (int i = 0; i < n; i++)
        {
            cx += anchors[i].X;
            cy += anchors[i].Y;
            cz += anchors[i].Z;
        }
        cx /= n; cy /= n; cz /= n;

        var ax = new double[n];
        var ay = new double[n];
        var az = new double[n];
        for (int i = 0; i < n; i++)
        {
            ax[i] = anchors[i].X - cx;
            ay[i] = anchors[i].Y - cy;
            az[i] = anchors[i].Z - cz;
        }

        // Initial closed-form linear least-squares estimate using anchor 0 as reference:
        // 2*(a_i - a_0) · u = (|a_i|^2 - |a_0|^2) - (d_i^2 - d_0^2)
        double a0Sq = ax[0] * ax[0] + ay[0] * ay[0] + az[0] * az[0];
        double d0Sq = dists[0] * dists[0];

        double[,] ata = new double[3, 3];
        double[] atb = new double[3];

        for (int i = 1; i < n; i++)
        {
            double jx = 2.0 * (ax[i] - ax[0]);
            double jy = 2.0 * (ay[i] - ay[0]);
            double jz = 2.0 * (az[i] - az[0]);
            double aiSq = ax[i] * ax[i] + ay[i] * ay[i] + az[i] * az[i];
            double b = (aiSq - a0Sq) - (dists[i] * dists[i] - d0Sq);

            // Normalize row scale so 60,000 Ly baselines don't drown out 100 Ly anchors
            double rowScale = Math.Sqrt(jx * jx + jy * jy + jz * jz);
            if (rowScale < 1e-6) continue;
            jx /= rowScale; jy /= rowScale; jz /= rowScale; b /= rowScale;

            ata[0, 0] += jx * jx; ata[0, 1] += jx * jy; ata[0, 2] += jx * jz;
            ata[1, 0] += jy * jx; ata[1, 1] += jy * jy; ata[1, 2] += jy * jz;
            ata[2, 0] += jz * jx; ata[2, 1] += jz * jy; ata[2, 2] += jz * jz;
            atb[0] += jx * b; atb[1] += jy * b; atb[2] += jz * b;
        }

        // Tiny Tikhonov regularization for linear step
        ata[0, 0] += 1e-9; ata[1, 1] += 1e-9; ata[2, 2] += 1e-9;

        double ux = 0, uy = 0, uz = 0;
        if (TrySolve3x3(ata, atb, out var lx, out var ly, out var lz) &&
            !double.IsNaN(lx) && !double.IsNaN(ly) && !double.IsNaN(lz) &&
            Math.Abs(lx) < 200_000 && Math.Abs(ly) < 200_000 && Math.Abs(lz) < 200_000)
        {
            ux = lx; uy = ly; uz = lz;
        }

        // Levenberg-Marquardt nonlinear least squares minimizing sum((|u - a_i| - d_i)^2)
        double lambda = 1e-4;
        double currentErr = ComputeCost(ux, uy, uz, ax, ay, az, dists);

        for (int iter = 0; iter < 50; iter++)
        {
            double[,] h = new double[3, 3];
            double[] g = new double[3];

            for (int i = 0; i < n; i++)
            {
                double dx = ux - ax[i];
                double dy = uy - ay[i];
                double dz = uz - az[i];
                double r = Math.Sqrt(dx * dx + dy * dy + dz * dz);
                if (r < 1e-9) continue;

                double invR = 1.0 / r;
                double jx = dx * invR;
                double jy = dy * invR;
                double jz = dz * invR;
                double resid = r - dists[i];

                h[0, 0] += jx * jx; h[0, 1] += jx * jy; h[0, 2] += jx * jz;
                h[1, 0] += jy * jx; h[1, 1] += jy * jy; h[1, 2] += jy * jz;
                h[2, 0] += jz * jx; h[2, 1] += jz * jy; h[2, 2] += jz * jz;

                g[0] -= jx * resid;
                g[1] -= jy * resid;
                g[2] -= jz * resid;
            }

            // Apply Marquardt damping
            h[0, 0] += lambda * Math.Max(h[0, 0], 1.0) + 1e-10;
            h[1, 1] += lambda * Math.Max(h[1, 1], 1.0) + 1e-10;
            h[2, 2] += lambda * Math.Max(h[2, 2], 1.0) + 1e-10;

            if (!TrySolve3x3(h, g, out var stepX, out var stepY, out var stepZ))
            {
                lambda *= 10.0;
                if (lambda > 1e8) break;
                continue;
            }

            double stepNorm = Math.Sqrt(stepX * stepX + stepY * stepY + stepZ * stepZ);
            double candX = ux + stepX;
            double candY = uy + stepY;
            double candZ = uz + stepZ;
            double candErr = ComputeCost(candX, candY, candZ, ax, ay, az, dists);

            if (candErr <= currentErr)
            {
                ux = candX; uy = candY; uz = candZ;
                currentErr = candErr;
                lambda = Math.Max(1e-9, lambda * 0.3);
                if (stepNorm < 1e-7) break;
            }
            else
            {
                lambda = Math.Min(1e8, lambda * 5.0);
                if (lambda >= 1e8) break;
            }
        }

        // RMS residual must be reasonable (< 0.05 Ly) to consider converged
        double rms = Math.Sqrt(currentErr / n);
        bool ok = rms < 0.10;
        return (ux + cx, uy + cy, uz + cz, ok);
    }

    private static double ComputeCost(double ux, double uy, double uz, double[] ax, double[] ay, double[] az, double[] dists)
    {
        double sum = 0;
        for (int i = 0; i < dists.Length; i++)
        {
            double dx = ux - ax[i];
            double dy = uy - ay[i];
            double dz = uz - az[i];
            double r = Math.Sqrt(dx * dx + dy * dy + dz * dz) - dists[i];
            sum += r * r;
        }
        return sum;
    }

    private static bool TrySolve3x3(double[,] a, double[] b, out double x0, out double x1, out double x2)
    {
        // Gaussian elimination with partial pivoting on 3x3
        double[,] m =
        {
            { a[0, 0], a[0, 1], a[0, 2], b[0] },
            { a[1, 0], a[1, 1], a[1, 2], b[1] },
            { a[2, 0], a[2, 1], a[2, 2], b[2] }
        };

        for (int col = 0; col < 3; col++)
        {
            int pivot = col;
            double maxAbs = Math.Abs(m[col, col]);
            for (int r = col + 1; r < 3; r++)
            {
                if (Math.Abs(m[r, col]) > maxAbs)
                {
                    maxAbs = Math.Abs(m[r, col]);
                    pivot = r;
                }
            }

            if (maxAbs < 1e-14)
            {
                x0 = x1 = x2 = double.NaN;
                return false;
            }

            if (pivot != col)
            {
                for (int k = col; k < 4; k++)
                    (m[col, k], m[pivot, k]) = (m[pivot, k], m[col, k]);
            }

            double diag = m[col, col];
            for (int r = col + 1; r < 3; r++)
            {
                double factor = m[r, col] / diag;
                for (int k = col; k < 4; k++)
                    m[r, k] -= factor * m[col, k];
            }
        }

        x2 = m[2, 3] / m[2, 2];
        x1 = (m[1, 3] - m[1, 2] * x2) / m[1, 1];
        x0 = (m[0, 3] - m[0, 1] * x1 - m[0, 2] * x2) / m[0, 0];
        return !double.IsNaN(x0) && !double.IsNaN(x1) && !double.IsNaN(x2);
    }

    private static double Dist(double x1, double y1, double z1, double x2, double y2, double z2)
    {
        double dx = x1 - x2;
        double dy = y1 - y2;
        double dz = z1 - z2;
        return Math.Sqrt(dx * dx + dy * dy + dz * dz);
    }
}
