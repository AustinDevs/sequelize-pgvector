/**
 * Distance Operators for pgvector
 *
 * Provides custom Sequelize operators for vector similarity search:
 * - Cosine Distance: <=> (lower = more similar)
 * - L2 (Euclidean) Distance: <-> (lower = more similar)
 * - Inner Product: <#> (higher = more similar, for normalized vectors)
 */

// Create unique symbols for our custom operators
export const VectorOp = {
  // Cosine distance operator: <=>
  // Returns value between 0 (identical) and 2 (opposite)
  cosineDistance: Symbol.for('pgvector.cosineDistance'),

  // L2 (Euclidean) distance operator: <->
  // Returns the straight-line distance between vectors
  l2Distance: Symbol.for('pgvector.l2Distance'),

  // Inner product (negative) operator: <#>
  // Returns negative inner product (for ORDER BY ASC compatibility)
  innerProduct: Symbol.for('pgvector.innerProduct'),

  // Convenience operators for similarity (1 - distance)
  cosineSimilarity: Symbol.for('pgvector.cosineSimilarity'),
  l2Similarity: Symbol.for('pgvector.l2Similarity'),
};

/**
 * SQL operator mappings for pgvector
 * These are used by the query generator
 */
export const vectorOperatorMap = {
  [VectorOp.cosineDistance]: '<=>', // Cosine distance
  [VectorOp.l2Distance]: '<->', // L2/Euclidean distance
  [VectorOp.innerProduct]: '<#>', // Negative inner product
};

/**
 * Register vector operators with Sequelize
 *
 * @param {Sequelize} sequelize - Sequelize instance
 * @returns {Object} Extended Op object with vector operators
 */
export function registerVectorOperators(sequelize) {
  const { Op } = sequelize.Sequelize;

  // Add our operators to Sequelize's Op object
  Object.assign(Op, {
    cosineDistance: VectorOp.cosineDistance,
    l2Distance: VectorOp.l2Distance,
    innerProduct: VectorOp.innerProduct,
    cosineSimilarity: VectorOp.cosineSimilarity,
    l2Similarity: VectorOp.l2Similarity,
  });

  // Extend the query generator's operator map
  const queryGenerator = sequelize.dialect.queryGenerator;
  if (queryGenerator && queryGenerator.OperatorMap) {
    Object.assign(queryGenerator.OperatorMap, vectorOperatorMap);
  }

  return Op;
}

/**
 * Build a raw SQL expression for vector distance
 *
 * @param {string} column - The vector column name
 * @param {number[]} vector - The query vector
 * @param {string} operator - Distance operator ('cosine', 'l2', 'innerProduct')
 * @returns {string} SQL expression
 */
export function distanceExpression(column, vector, operator = 'cosine') {
  const vectorStr = `'[${vector.join(',')}]'::vector`;

  switch (operator) {
    case 'cosine':
      return `${column} <=> ${vectorStr}`;
    case 'l2':
      return `${column} <-> ${vectorStr}`;
    case 'innerProduct':
      return `${column} <#> ${vectorStr}`;
    default:
      throw new Error(`Unknown distance operator: ${operator}`);
  }
}

/**
 * Build a raw SQL expression for vector similarity (1 - distance)
 *
 * @param {string} column - The vector column name
 * @param {number[]} vector - The query vector
 * @param {string} operator - Distance operator ('cosine', 'l2')
 * @returns {string} SQL expression
 */
export function similarityExpression(column, vector, operator = 'cosine') {
  const distanceExpr = distanceExpression(column, vector, operator);

  switch (operator) {
    case 'cosine':
      // Cosine similarity = 1 - cosine distance
      return `(1 - (${distanceExpr}))`;
    case 'l2':
      // L2 similarity = 1 / (1 + L2 distance)
      return `(1.0 / (1.0 + (${distanceExpr})))`;
    case 'innerProduct':
      // Inner product is already a similarity measure (negate the negative)
      return `(-(${distanceExpr}))`;
    default:
      throw new Error(`Unknown similarity operator: ${operator}`);
  }
}

/**
 * Get the appropriate index operator class for a distance type
 *
 * @param {string} operator - Distance operator ('cosine', 'l2', 'innerProduct')
 * @returns {string} PostgreSQL operator class name
 */
export function getOperatorClass(operator = 'cosine') {
  switch (operator) {
    case 'cosine':
      return 'vector_cosine_ops';
    case 'l2':
      return 'vector_l2_ops';
    case 'innerProduct':
      return 'vector_ip_ops';
    default:
      throw new Error(`Unknown operator: ${operator}`);
  }
}

export default {
  VectorOp,
  vectorOperatorMap,
  registerVectorOperators,
  distanceExpression,
  similarityExpression,
  getOperatorClass,
};
