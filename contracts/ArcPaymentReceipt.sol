// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Native USDC payment receiver for Arc Testnet.
contract ArcPaymentReceipt {
 address public immutable owner;
 uint256 public totalReceived;

 struct Receipt {
 address payer;
 uint256 amount;
 string memo;
 uint256 timestamp;
 }

 mapping(bytes32 => Receipt) public receipts;

 event PaymentReceived(
 bytes32 indexed receiptId,
 address indexed payer,
 uint256 amount,
 string memo
 );
 event Withdrawal(address indexed to, uint256 amount);

 error EmptyPayment();
 error EmptyReference();
 error NotOwner();
 error TransferFailed();

 constructor() {
 owner = msg.sender;
 }

 modifier onlyOwner() {
 if (msg.sender != owner) revert NotOwner();
 _;
 }

 function pay(string calldata memo) external payable returns (bytes32 receiptId) {
 if (msg.value == 0) revert EmptyPayment();
 if (bytes(memo).length == 0) revert EmptyReference();

 receiptId = keccak256(
 abi.encodePacked(msg.sender, msg.value, memo, block.number, address(this))
 );
 receipts[receiptId] = Receipt({
 payer: msg.sender,
 amount: msg.value,
 memo: memo,
 timestamp: block.timestamp
 });
 totalReceived += msg.value;

 emit PaymentReceived(receiptId, msg.sender, msg.value, memo);
 }

 receive() external payable {
 bytes32 receiptId = keccak256(
 abi.encodePacked(msg.sender, msg.value, block.number, address(this))
 );
 receipts[receiptId] = Receipt({
 payer: msg.sender,
 amount: msg.value,
 memo: 'native-transfer',
 timestamp: block.timestamp
 });
 totalReceived += msg.value;

 emit PaymentReceived(receiptId, msg.sender, msg.value, 'native-transfer');
 }

 function withdraw(address payable to, uint256 amount) external onlyOwner {
 uint256 value = amount == 0 ? address(this).balance : amount;
 (bool ok,) = to.call{value: value}("");
        if (!ok) revert TransferFailed();

        emit Withdrawal(to, value);
    }
}
