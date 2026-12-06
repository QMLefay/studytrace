# Lecture 3: Linear Regression and Gradient Descent

## Linear regression
Linear regression models a target y as a weighted sum of input features: y_hat = w^T x + b. The weights w and bias b are learned from data. The most common loss is mean squared error (MSE): the average of (y_hat - y)^2 over training examples. MSE penalizes large errors more than small ones because errors are squared.

The closed-form solution (normal equation) is w = (X^T X)^{-1} X^T y. It is exact but costs O(d^3) to invert X^T X, which is slow when the number of features d is large, and fails when X^T X is singular.

## Gradient descent
Gradient descent minimizes a loss by repeatedly stepping opposite the gradient: w <- w - eta * grad L(w). The learning rate eta controls step size. If eta is too large the loss can diverge or oscillate; if too small, training is slow.
Batch gradient descent uses all examples per step. Stochastic gradient descent (SGD) uses one example per step: noisy but cheap, and the noise can help escape shallow local minima. Mini-batch gradient descent uses small batches (e.g. 32-256) and is the standard in deep learning because it balances noise and GPU efficiency.

## Feature scaling
When features have very different ranges, the loss surface becomes elongated and gradient descent zig-zags. Standardization (subtract mean, divide by standard deviation) makes features comparable and speeds up convergence.

## Overfitting and regularization
A model that fits training data very well but generalizes poorly is overfitting. Ridge regression (L2) adds lambda * ||w||^2 to the loss, shrinking weights toward zero. Lasso (L1) adds lambda * ||w||_1 and can set some weights exactly to zero, performing feature selection. The regularization strength lambda is chosen with a validation set or cross-validation.

## Evaluation
Split data into training, validation and test sets. The test set must only be used once, at the end, to estimate generalization. R^2 measures the fraction of variance in y explained by the model; R^2 = 1 is a perfect fit, and R^2 = 0 means no better than predicting the mean.
